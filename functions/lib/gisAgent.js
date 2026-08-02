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
exports.gisAgent = void 0;
const functions = __importStar(require("firebase-functions"));
const admin = __importStar(require("firebase-admin"));
const genai_1 = require("@google/genai");
if (!admin.apps.length) {
    admin.initializeApp();
}
const db = admin.firestore();
exports.gisAgent = functions.https.onRequest(async (req, res) => {
    if (req.method !== 'POST') {
        res.status(405).send('Method Not Allowed');
        return;
    }
    const { query, userId, phase } = req.body;
    if (!query) {
        res.status(400).json({ error: 'Query is required' });
        return;
    }
    const reportRef = db.collection('gis_reports').doc();
    await reportRef.set({
        status: 'pending',
        query,
        userId: userId || 'anonymous',
        phase: phase || 'analysis',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.json({ reportId: reportRef.id });
    // Process asynchronously
    (async () => {
        try {
            await reportRef.update({ status: 'processing' });
            const apiKey = process.env.GEMINI_API_KEY;
            if (!apiKey)
                throw new Error('GEMINI_API_KEY environment variable is not set');
            const ai = new genai_1.GoogleGenAI({
                apiKey,
                httpOptions: {
                    headers: {
                        'User-Agent': 'aistudio-build',
                    }
                }
            });
            const result = await ai.models.generateContent({
                model: "gemini-3-flash-preview",
                contents: `Act as a GIS assistant. Analyze this query: "${query}" from user ${userId}. Provide spatial recommendations.`
            });
            const text = result.text;
            await reportRef.update({
                status: 'complete',
                result: text,
                completedAt: admin.firestore.FieldValue.serverTimestamp()
            });
        }
        catch (err) {
            console.error('GIS Agent Error:', err);
            await reportRef.update({
                status: 'error',
                error: err.message,
                completedAt: admin.firestore.FieldValue.serverTimestamp()
            });
        }
    })();
});
//# sourceMappingURL=gisAgent.js.map