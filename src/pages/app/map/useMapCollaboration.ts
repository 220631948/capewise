/**
 * ============================================================
 * FILE: src/pages/app/map/useMapCollaboration.ts
 * PURPOSE:
 *   React hook managing shared map workspace selection, URL share-link
 *   hydration, location-pinned spatial comments, and comment pin placement
 *   mode for MapPage.tsx.
 *
 * RESPONSIBILITIES:
 *   - Fetch shared map workspaces only when the collaboration hub is opened
 *     or a shared workspace URL parameter is present (zero overhead on solo sessions)
 *   - Load spatial comment threads only for the active workspace
 *   - Restore saved viewport coordinates, zoom, active layers, and basemap
 *     when opening a shared workspace link or focusing a spatial comment thread
 *   - Coordinate map click pin placement state with CollaborationPanel
 *
 * ARCHITECTURE ROLE:
 *   MapPage helper hook under src/pages/app/map/.
 *
 * KEY ELEMENTS:
 *   - useMapCollaboration(options)
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef, useState)
 *   - @/services/mapWorkspacesService
 *   - ./useMapSessionBinding (parseMapUrlState)
 *
 * DATA FLOW:
 *   Input: user, searchParams, showCollaborationPanel, map viewport/layer callbacks.
 *   Output: workspace state, spatial comments, pin placement state, and handlers.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for shared map workspaces and location-pinned comments.
 *
 * AI AGENT NOTES:
 *   - Keep solo map sessions free of workspace/comment queries until the user
 *     opens the collaboration hub or navigates via a ?workspace= link.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  getSharedMapWorkspace,
  listSharedMapWorkspaces,
  listWorkspaceComments,
  type ClientSharedMapWorkspace,
  type ClientSpatialComment,
  type WorkspaceViewportSnapshot,
} from '@/services/mapWorkspacesService';
import { parseMapUrlState } from './useMapSessionBinding';

export interface UseMapCollaborationOptions {
  searchParams: URLSearchParams;
  showCollaborationPanel: boolean;
  onOpenCollaborationPanel: () => void;
  onRestoreViewport: (viewport: WorkspaceViewportSnapshot) => void;
}

export function useMapCollaboration({
  searchParams,
  showCollaborationPanel,
  onOpenCollaborationPanel,
  onRestoreViewport,
}: UseMapCollaborationOptions) {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const [workspaces, setWorkspaces] = useState<ClientSharedMapWorkspace[]>([]);
  const [workspacesLoading, setWorkspacesLoading] = useState(false);
  const [workspacesError, setWorkspacesError] = useState<string | null>(null);
  const [activeWorkspace, setActiveWorkspace] = useState<ClientSharedMapWorkspace | null>(null);
  const [activeShareToken, setActiveShareToken] = useState<string | null>(null);

  const [comments, setComments] = useState<ClientSpatialComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [selectedCommentId, setSelectedCommentId] = useState<string | null>(null);

  const [isPlacingCommentPin, setIsPlacingCommentPin] = useState(false);
  const [pendingCommentCoords, setPendingCommentCoords] = useState<{ lat: number; lng: number } | null>(null);

  const hydratedWorkspaceParamRef = useRef<string | null>(null);

  const refreshWorkspaces = useCallback(async () => {
    if (!user) return;
    setWorkspacesLoading(true);
    setWorkspacesError(null);
    try {
      const idToken = await user.getIdToken();
      const list = await listSharedMapWorkspaces(idToken);
      setWorkspaces(list);
    } catch (err: unknown) {
      setWorkspacesError(err instanceof Error ? err.message : 'Failed to load shared workspaces.');
    } finally {
      setWorkspacesLoading(false);
    }
  }, [user]);

  // Fetch workspaces list only when the collaboration panel is opened
  useEffect(() => {
    if (!showCollaborationPanel || !user) return;
    void refreshWorkspaces();
  }, [showCollaborationPanel, user, refreshWorkspaces]);

  // Hydrate shared workspace from ?workspace=<id>&shareToken=<token> URL parameters
  useEffect(() => {
    if (!user) return;
    const parsed = parseMapUrlState(searchParams);
    const wsId = parsed.workspace ?? null;
    const token = parsed.shareToken ?? null;
    if (!wsId) return;
    const key = `${wsId}:${token || ''}`;
    if (hydratedWorkspaceParamRef.current === key) return;
    hydratedWorkspaceParamRef.current = key;

    let cancelled = false;
    (async () => {
      setWorkspacesLoading(true);
      setWorkspacesError(null);
      try {
        const idToken = await user.getIdToken();
        const ws = await getSharedMapWorkspace(idToken, wsId, token);
        if (cancelled) return;
        setActiveWorkspace(ws);
        setActiveShareToken(token || ws.shareToken);
        setWorkspaces((prev) => (prev.some((item) => item.id === ws.id) ? prev : [ws, ...prev]));
        onRestoreViewport(ws.viewport);
        onOpenCollaborationPanel();
      } catch (err: unknown) {
        if (!cancelled) {
          setWorkspacesError(err instanceof Error ? err.message : 'Unable to open shared map workspace.');
        }
      } finally {
        if (!cancelled) setWorkspacesLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, searchParams, onRestoreViewport, onOpenCollaborationPanel]);

  // Fetch spatial comments ONLY when an active shared workspace is selected
  const activeWorkspaceId = activeWorkspace?.id ?? null;
  useEffect(() => {
    if (!activeWorkspaceId || !user) {
      setComments([]);
      setSelectedCommentId(null);
      setIsPlacingCommentPin(false);
      setPendingCommentCoords(null);
      return;
    }

    let cancelled = false;
    (async () => {
      setCommentsLoading(true);
      try {
        const idToken = await user.getIdToken();
        const list = await listWorkspaceComments(idToken, activeWorkspaceId, activeShareToken);
        if (!cancelled) {
          setComments(list);
        }
      } catch {
        if (!cancelled) {
          setComments([]);
        }
      } finally {
        if (!cancelled) setCommentsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, activeShareToken, user]);

  const handleSelectWorkspace = useCallback(
    (workspace: ClientSharedMapWorkspace | null) => {
      setActiveWorkspace(workspace);
      setActiveShareToken(workspace?.shareToken ?? null);
      setSelectedCommentId(null);
      setIsPlacingCommentPin(false);
      setPendingCommentCoords(null);
      if (workspace) {
        onRestoreViewport(workspace.viewport);
      }
    },
    [onRestoreViewport],
  );

  const handleWorkspaceUpdated = useCallback((updated: ClientSharedMapWorkspace) => {
    setActiveWorkspace((prev) => (prev && prev.id === updated.id ? updated : prev));
    setWorkspaces((prev) => {
      const exists = prev.some((ws) => ws.id === updated.id);
      return exists ? prev.map((ws) => (ws.id === updated.id ? updated : ws)) : [updated, ...prev];
    });
  }, []);

  const handleTogglePinPlacement = useCallback(() => {
    setIsPlacingCommentPin((prev) => {
      const next = !prev;
      if (!next) {
        setPendingCommentCoords(null);
      }
      return next;
    });
  }, []);

  const handleCancelPinPlacement = useCallback(() => {
    setIsPlacingCommentPin(false);
    setPendingCommentCoords(null);
  }, []);

  const handleMapPinPlaced = useCallback((lat: number, lng: number) => {
    setPendingCommentCoords({ lat, lng });
    setIsPlacingCommentPin(false);
    onOpenCollaborationPanel();
  }, [onOpenCollaborationPanel]);

  const handleFocusComment = useCallback(
    (comment: ClientSpatialComment) => {
      setSelectedCommentId(comment.id);
      onRestoreViewport({
        ...comment.viewport,
        lat: comment.lat,
        lng: comment.lng,
      });
    },
    [onRestoreViewport],
  );

  const handlePinMarkerClick = useCallback(
    (comment: ClientSpatialComment) => {
      setSelectedCommentId(comment.id);
      onOpenCollaborationPanel();
      onRestoreViewport({
        ...comment.viewport,
        lat: comment.lat,
        lng: comment.lng,
      });
    },
    [onOpenCollaborationPanel, onRestoreViewport],
  );

  return {
    workspaces,
    workspacesLoading,
    workspacesError,
    activeWorkspace,
    activeShareToken,
    comments,
    commentsLoading,
    selectedCommentId,
    isPlacingCommentPin,
    pendingCommentCoords,
    refreshWorkspaces,
    handleSelectWorkspace,
    handleWorkspaceUpdated,
    handleTogglePinPlacement,
    handleCancelPinPlacement,
    handleMapPinPlaced,
    handleFocusComment,
    handlePinMarkerClick,
    setComments,
  };
}
