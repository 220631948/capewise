/**
 * ============================================================
 * FILE: functions/lib/invite.js
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's functions layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateInviteCode = void 0;
const https_1 = require("firebase-functions/v2/https");
const admin = __importStar(require("firebase-admin"));
if (!admin.apps.length) {
    admin.initializeApp();
}
const db = admin.firestore();
exports.validateInviteCode = (0, https_1.onCall)(async (request) => {
    // Check auth
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'User must be logged in to claim an invitation code.');
    }
    const { inviteCode } = request.data || {};
    if (!inviteCode || typeof inviteCode !== 'string') {
        throw new https_1.HttpsError('invalid-argument', 'An inviteCode string parameter is required.');
    }
    const cleanCode = inviteCode.trim().toUpperCase();
    try {
        const inviteDocRef = db.collection('tenant_invites').doc(cleanCode);
        const inviteSnap = await inviteDocRef.get();
        if (!inviteSnap.exists) {
            throw new https_1.HttpsError('not-found', 'The entered invitation code is invalid.');
        }
        const inviteData = inviteSnap.data();
        if (!inviteData) {
            throw new https_1.HttpsError('not-found', 'Invitation code data is empty.');
        }
        const { active, maxClaims, claimsCount, tenantId, role, expiresAt, claimedBy = [] } = inviteData;
        // Check active state
        if (active === false) {
            throw new https_1.HttpsError('failed-precondition', 'This invitation code is no longer active.');
        }
        // Check expiration
        if (expiresAt) {
            const expiryDate = expiresAt.toDate ? expiresAt.toDate() : new Date(expiresAt);
            if (new Date() > expiryDate) {
                throw new https_1.HttpsError('failed-precondition', 'This invitation code has expired.');
            }
        }
        // Check claims limit
        if (maxClaims !== undefined && claimsCount !== undefined && claimsCount >= maxClaims) {
            throw new https_1.HttpsError('resource-exhausted', 'This invitation code has already been fully claimed.');
        }
        // Check if current user has already claimed it
        if (claimedBy.includes(request.auth.uid)) {
            throw new https_1.HttpsError('already-exists', 'You have already claimed this invitation code.');
        }
        // Succeeded! Increment claim counters and track users atomically
        await inviteDocRef.update({
            claimsCount: admin.firestore.FieldValue.increment(1),
            claimedBy: admin.firestore.FieldValue.arrayUnion(request.auth.uid)
        });
        // Assign tenantId & role to user JWT custom claims securely
        await admin.auth().setCustomUserClaims(request.auth.uid, {
            tenantId,
            role: role || 'standard_user'
        });
        // Also update user's profile document inside Firestore for state synchronization
        const profileRef = db.collection('user_profiles').doc(request.auth.uid);
        await profileRef.set({
            tenantId,
            role: role || 'standard_user',
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        return {
            success: true,
            tenantId,
            role: role || 'standard_user',
            message: `Successfully validated invite. Assigned to Tenant ${tenantId} as role ${role || 'standard_user'}.`
        };
    }
    catch (error) {
        if (error instanceof https_1.HttpsError) {
            throw error;
        }
        console.error('Error validating invite code:', error);
        throw new https_1.HttpsError('internal', error.message || 'An internal error occurred during verification.');
    }
});
//# sourceMappingURL=invite.js.map