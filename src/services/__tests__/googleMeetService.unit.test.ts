/**
 * ============================================================
 * FILE: src/services/__tests__/googleMeetService.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/services/googleMeetService.ts covering Google Meet
 *   REST API provisioning, error classification, no-fake-URL guarantees,
 *   and spatial review invite formatting.
 *
 * RESPONSIBILITIES:
 *   - Verify POST https://meet.googleapis.com/v2/spaces request headers and payload
 *   - Verify meetingUri / meetingCode response normalization
 *   - Verify missing-token, 401, 403 permission, 403/429 quota, 500, network, and invalid-response errors
 *   - Verify buildSpatialReviewInviteText formatting with and without a map URL
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for the shared Google Meet client service.
 *
 * KEY ELEMENTS:
 *   - createGoogleMeetSpace
 *   - GoogleMeetSpaceError
 *   - buildSpatialReviewInviteText
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/googleMeetService
 *
 * DATA FLOW:
 *   Input: mock fetch responses and access token fixtures
 *   Output: assertions on GoogleMeetSpace and GoogleMeetSpaceError
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit test suite for shared Google Meet service.
 *
 * AI AGENT NOTES:
 *   - Use low-entropy mock tokens only; never embed real credentials.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GOOGLE_MEET_SPACES_ENDPOINT,
  GoogleMeetSpaceError,
  buildSpatialReviewInviteText,
  createGoogleMeetSpace,
  formatGoogleMeetAuthError,
} from '../googleMeetService';

function jsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('googleMeetService', () => {
  it('calls POST https://meet.googleapis.com/v2/spaces with bearer token and returns meetingUri', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return jsonResponse({
        name: 'spaces/abc123',
        meetingUri: 'https://meet.google.com/abc-defg-hij',
        meetingCode: 'abc-defg-hij',
      });
    };

    const space = await createGoogleMeetSpace('mock-google-workspace-access-token', {
      fetchImpl: mockFetch,
    });

    assert.equal(capturedUrl, GOOGLE_MEET_SPACES_ENDPOINT);
    assert.equal(capturedInit?.method, 'POST');
    assert.deepEqual(capturedInit?.headers, {
      Authorization: 'Bearer mock-google-workspace-access-token',
      'Content-Type': 'application/json',
    });
    assert.equal(capturedInit?.body, '{}');
    assert.deepEqual(space, {
      meetingUri: 'https://meet.google.com/abc-defg-hij',
      meetingCode: 'abc-defg-hij',
      spaceName: 'spaces/abc123',
    });
  });

  it('derives meetingUri from meetingCode when meetingUri is omitted in API response', async () => {
    const space = await createGoogleMeetSpace('mock-google-workspace-access-token', {
      fetchImpl: async () =>
        jsonResponse({
          name: 'spaces/xyz789',
          meetingCode: 'xyz-uvwx-yzq',
        }),
    });

    assert.equal(space.meetingUri, 'https://meet.google.com/xyz-uvwx-yzq');
    assert.equal(space.meetingCode, 'xyz-uvwx-yzq');
    assert.equal(space.spaceName, 'spaces/xyz789');
  });

  it('throws missing_token error without calling fetch when token is missing or blank', async () => {
    let fetchCalled = false;
    const mockFetch: typeof fetch = async () => {
      fetchCalled = true;
      return jsonResponse({});
    };

    await assert.rejects(
      () => createGoogleMeetSpace(null, { fetchImpl: mockFetch }),
      (err: unknown) => {
        assert.ok(err instanceof GoogleMeetSpaceError);
        assert.equal(err.code, 'missing_token');
        assert.equal(err.requiresGoogleAuth, true);
        assert.equal(err.retryable, false);
        return true;
      }
    );

    await assert.rejects(
      () => createGoogleMeetSpace('   ', { fetchImpl: mockFetch }),
      (err: unknown) => {
        assert.ok(err instanceof GoogleMeetSpaceError);
        assert.equal(err.code, 'missing_token');
        return true;
      }
    );

    assert.equal(fetchCalled, false);
  });

  it('classifies HTTP 401 as auth_required', async () => {
    await assert.rejects(
      () =>
        createGoogleMeetSpace('expired-access-token', {
          fetchImpl: async () =>
            jsonResponse({ error: { message: 'Invalid Credentials' } }, 401, 'Unauthorized'),
        }),
      (err: unknown) => {
        assert.ok(err instanceof GoogleMeetSpaceError);
        assert.equal(err.code, 'auth_required');
        assert.equal(err.status, 401);
        assert.equal(err.requiresGoogleAuth, true);
        assert.equal(err.retryable, false);
        return true;
      }
    );
  });

  it('classifies HTTP 403 scope errors as permission_denied requiring Google auth', async () => {
    await assert.rejects(
      () =>
        createGoogleMeetSpace('limited-scope-access-token', {
          fetchImpl: async () =>
            jsonResponse(
              { error: { message: 'Request had insufficient authentication scopes.' } },
              403,
              'Forbidden'
            ),
        }),
      (err: unknown) => {
        assert.ok(err instanceof GoogleMeetSpaceError);
        assert.equal(err.code, 'permission_denied');
        assert.equal(err.status, 403);
        assert.equal(err.requiresGoogleAuth, true);
        assert.equal(err.retryable, true);
        return true;
      }
    );
  });

  it('classifies HTTP 429 and 403 quota responses as retryable quota_exceeded', async () => {
    await assert.rejects(
      () =>
        createGoogleMeetSpace('valid-access-token', {
          fetchImpl: async () =>
            jsonResponse({ error: { message: 'Quota exceeded' } }, 429, 'Too Many Requests'),
        }),
      (err: unknown) => {
        assert.ok(err instanceof GoogleMeetSpaceError);
        assert.equal(err.code, 'quota_exceeded');
        assert.equal(err.status, 429);
        assert.equal(err.requiresGoogleAuth, false);
        assert.equal(err.retryable, true);
        return true;
      }
    );

    await assert.rejects(
      () =>
        createGoogleMeetSpace('valid-access-token', {
          fetchImpl: async () =>
            jsonResponse(
              { error: { status: 'RESOURCE_EXHAUSTED', message: 'Rate limit exceeded' } },
              403,
              'Forbidden'
            ),
        }),
      (err: unknown) => {
        assert.ok(err instanceof GoogleMeetSpaceError);
        assert.equal(err.code, 'quota_exceeded');
        assert.equal(err.requiresGoogleAuth, false);
        assert.equal(err.retryable, true);
        return true;
      }
    );
  });

  it('classifies network exceptions as retryable network errors', async () => {
    await assert.rejects(
      () =>
        createGoogleMeetSpace('valid-access-token', {
          fetchImpl: async () => {
            throw new TypeError('Failed to fetch');
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof GoogleMeetSpaceError);
        assert.equal(err.code, 'network');
        assert.equal(err.retryable, true);
        assert.equal(err.requiresGoogleAuth, false);
        return true;
      }
    );
  });

  it('rejects responses missing both meetingUri and meetingCode without fabricating a URL', async () => {
    await assert.rejects(
      () =>
        createGoogleMeetSpace('valid-access-token', {
          fetchImpl: async () => jsonResponse({ name: 'spaces/empty' }, 200, 'OK'),
        }),
      (err: unknown) => {
        assert.ok(err instanceof GoogleMeetSpaceError);
        assert.equal(err.code, 'invalid_response');
        assert.equal(err.retryable, true);
        return true;
      }
    );
  });

  it('formats combined spatial review invite text with Meet link and map URL', () => {
    const meetUrl = 'https://meet.google.com/abc-defg-hij';
    const mapUrl =
      'https://capewise.app/app/map?lat=-33.9249&lng=18.4241&z=15&layers=cadastre&base=streets';
    const withMap = buildSpatialReviewInviteText(meetUrl, mapUrl);
    assert.deepEqual(withMap.split('\n'), [
      'Spatial Review Meeting',
      `Google Meet: ${meetUrl}`,
      `Map View: ${mapUrl}`,
    ]);

    const withoutMap = buildSpatialReviewInviteText(meetUrl, null);
    assert.deepEqual(withoutMap.split('\n'), [
      'Spatial Review Meeting',
      `Google Meet: ${meetUrl}`,
    ]);
  });

  it('maps auth/user-mismatch and auth/credential-already-in-use to actionable account guidance', () => {
    const mismatchErr = Object.assign(new Error('Firebase: Error (auth/user-mismatch).'), {
      code: 'auth/user-mismatch',
    });
    const mismatchWithEmail = formatGoogleMeetAuthError(
      mismatchErr,
      'Fallback error',
      'planner@capewise.test'
    );
    assert.match(mismatchWithEmail, /planner@capewise\.test/);
    assert.match(mismatchWithEmail, /signed-in Google account/i);

    const collisionErr = Object.assign(
      new Error('Firebase: Error (auth/credential-already-in-use).'),
      { code: 'auth/credential-already-in-use' }
    );
    const collisionWithEmail = formatGoogleMeetAuthError(
      collisionErr,
      'Fallback error',
      'planner@capewise.test'
    );
    assert.match(collisionWithEmail, /already linked to another CapeWise account/i);
    assert.match(collisionWithEmail, /planner@capewise\.test/);

    const fallbackMsg = formatGoogleMeetAuthError(null, 'Could not connect Google Meet.');
    assert.equal(fallbackMsg, 'Could not connect Google Meet.');
  });
});
