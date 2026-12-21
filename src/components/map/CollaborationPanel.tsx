/**
 * ============================================================
 * FILE: src/components/map/CollaborationPanel.tsx
 * PURPOSE:
 *   Panel for managing collaborative map sessions and sharing context with team
 *   members. Lists active collaborators and session controls for the current
 *   project workspace.
 *
 * RESPONSIBILITIES:
 *   - Display active collaborators and their presence
 *   - Provide session/share actions for the workspace
 *   - Surface collaboration status and errors
 *
 * ARCHITECTURE ROLE:
 *   Workspace-level collaboration UI layered over the map application shell.
 *
 * KEY ELEMENTS:
 *   - CollaborationPanel component
 *   - Collaborator/session state
 *   - Share/presence actions
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - UI primitives (Card, Button)
 *   - Collaboration/session data source
 *
 * DATA FLOW:
 *   Input:
 *     Session/collaborator data, workspace context.
 *   Output:
 *     Share/session actions; presence rendering.
 *
 * CHANGE NOTES:
 *   - Depends on workspace membership from the active tenant context.
 *
 * AI AGENT NOTES:
 *   - Keep realtime presence updates debounced to avoid churn.
 * ============================================================
 */
import React, { useState } from 'react';
import { Video, Users, Link as LinkIcon, Plus, Copy, Check, ExternalLink, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';

interface CollaborationPanelProps {
  onClose?: () => void;
}

export const CollaborationPanel: React.FC<CollaborationPanelProps> = ({ onClose }) => {
  const [meetingUrl, setMeetingUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);

  const generateMeetLink = () => {
    setIsGenerating(true);
    // Simulate API call to Google Workspace/Meet SDK to create a meeting
    setTimeout(() => {
      const code = Math.random().toString(36).substring(2, 5) + '-' + Math.random().toString(36).substring(2, 6) + '-' + Math.random().toString(36).substring(2, 5);
      setMeetingUrl(`https://meet.google.com/${code}`);
      setIsGenerating(false);
    }, 1500);
  };

  const copyLink = () => {
    if (meetingUrl) {
      navigator.clipboard.writeText(meetingUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="flex flex-col h-full bg-surface-50 dark:bg-surface-900">
      <div className="flex items-center justify-between p-4 border-b border-surface-200 dark:border-surface-700">
        <div className="flex items-center gap-2 text-surface-900 dark:text-surface-50">
          <Users className="w-5 h-5" />
          <h2 className="font-bold">Collaboration</h2>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close collaboration panel"
            className="p-1 hover:bg-surface-100 dark:hover:bg-surface-800 rounded-md text-surface-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-state-success focus-visible:ring-offset-2 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="p-4 flex-1 overflow-y-auto space-y-6">
        <div className="bg-primary-50 border border-primary-100 rounded-xl p-4 text-center">
          <div className="w-12 h-12 bg-primary-100 rounded-full flex items-center justify-center mx-auto mb-3">
            <Video className="w-6 h-6 text-primary-600" />
          </div>
          <h3 className="font-bold text-surface-900 dark:text-surface-50 mb-1">Google Meet Integration</h3>
          <p className="text-xs text-surface-500 mb-4 px-2">
            Start a virtual spatial review session. Invite colleagues to securely view and annotate this exact urban area.
          </p>

          {!meetingUrl ? (
            <Button 
              onClick={generateMeetLink}
              disabled={isGenerating}
              className="w-full bg-primary-600 hover:bg-primary-700 text-white font-semibold"
            >
              {isGenerating ? (
                <>
                  <Video className="w-4 h-4 mr-2 animate-pulse" />
                  Generating...
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4 mr-2" />
                  Create Video Meeting
                </>
              )}
            </Button>
          ) : (
            <div className="space-y-3">
              <div className="bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 rounded-lg p-3 flex justify-between items-center text-sm">
                <span className="text-surface-700 dark:text-surface-200 font-mono turncate overflow-hidden">{meetingUrl}</span>
                <button 
                  type="button"
                  onClick={copyLink}
                  aria-label={copied ? "Meeting link copied to clipboard" : "Copy meeting link to clipboard"}
                  className="p-1.5 hover:bg-surface-100 dark:hover:bg-surface-800 rounded-md text-surface-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-state-success focus-visible:ring-offset-2 transition-colors"
                  title="Copy link"
                >
                  {copied ? <Check className="w-4 h-4 text-state-success" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
              
              <div className="flex gap-2">
                <a 
                  href={meetingUrl} 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="flex-1 flex items-center justify-center gap-2 bg-state-success-solid hover:bg-state-success-solid/90 text-white px-4 py-2 rounded-lg font-semibold text-sm transition-colors shadow-sm"
                >
                  <ExternalLink className="w-4 h-4" />
                  Join Now
                </a>
                <Button variant="outline" onClick={() => setMeetingUrl(null)} className="px-3">
                  Reset
                </Button>
              </div>
            </div>
          )}
        </div>

        <div>
           <h4 className="text-xs font-bold uppercase tracking-widest text-surface-500 mb-3 ml-1">Team Workspace</h4>
           <div className="bg-surface-50 dark:bg-surface-900 border border-surface-100 dark:border-surface-800 rounded-lg p-3 text-center">
             <LinkIcon className="w-5 h-5 text-surface-400 mx-auto mb-2" />
             <p className="text-xs text-surface-500">
               Live map synchronization is disabled in standard view. Click to initiate a shared multiplayer canvas.
             </p>
           </div>
        </div>
      </div>
    </div>
  );
};
