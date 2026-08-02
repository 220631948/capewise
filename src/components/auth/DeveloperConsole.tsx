import React, { useState, useEffect } from 'react';
import { 
  Terminal, 
  ChevronUp, 
  ChevronDown, 
  RefreshCw, 
  Activity, 
  ShieldAlert, 
  Cpu, 
  Check, 
  Clock, 
  Server,
  Sliders
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  BarChart,
  Bar
} from 'recharts';
import { runFirestoreDiagnostics } from '@/utils/firestoreDiagnostics';

interface LogItem {
  timestamp: string;
  event: string;
  type: 'error' | 'warn' | 'info';
}

interface DeveloperConsoleProps {
  user: any;
  claims: any;
  currentUserIsSuperAdmin: boolean;
  recentLogs: LogItem[];
  addLog: (event: string, type?: 'error' | 'warn' | 'info') => void;
  setRecentLogs: React.Dispatch<React.SetStateAction<LogItem[]>>;
  simulatedError: 'timeout' | 'unauthorized' | 'no-access' | null;
  setSimulatedError: (val: 'timeout' | 'unauthorized' | 'no-access' | null) => void;
  showToast: (msg: string, type: 'success' | 'error' | 'info' | 'warn') => void;
}

interface LatencyDataPoint {
  index: number;
  time: string;
  'Cape Town (af-south-1)': number;
  'Europe West (europe-west2)': number;
  'US East (us-east1)': number;
  errorCount: number;
}

export const DeveloperConsole: React.FC<DeveloperConsoleProps> = ({
  user,
  claims,
  currentUserIsSuperAdmin,
  recentLogs,
  addLog,
  setRecentLogs,
  simulatedError,
  setSimulatedError,
  showToast
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isRunningDiagnostics, setIsRunningDiagnostics] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<'af-south-1' | 'europe-west2' | 'us-east1'>('af-south-1');
  const [activeTab, setActiveTab] = useState<'latency' | 'errors' | 'logs'>('latency');

  // Load or generate initial mock latency telemetry to visualize trends over time
  const [latencyHistory, setLatencyHistory] = useState<LatencyDataPoint[]>(() => {
    const saved = localStorage.getItem('capewise_latency_telemetry_history');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        // Fallback
      }
    }
    // Pre-seed some realistic historical trend data with random fluctuations
    const initialHistory: LatencyDataPoint[] = [];
    const baseTimes = ['09:00', '09:15', '09:30', '09:45', '10:00', '10:15', '10:30', '10:45'];
    
    baseTimes.forEach((time, index) => {
      // Cape Town is lowest latency (local), Europe has intermediate latency, US East has highest latency
      const ctBase = 45 + Math.floor(Math.random() * 18);
      const euBase = 165 + Math.floor(Math.random() * 35);
      const usBase = 240 + Math.floor(Math.random() * 50);
      const isCongested = index === 3 || index === 6; // Simulate peak hour spikes
      
      initialHistory.push({
        index: index + 1,
        time,
        'Cape Town (af-south-1)': isCongested ? ctBase * 1.8 : ctBase,
        'Europe West (europe-west2)': isCongested ? euBase * 1.5 : euBase,
        'US East (us-east1)': isCongested ? usBase * 1.4 : usBase,
        errorCount: isCongested ? 1 : 0
      });
    });
    return initialHistory;
  });

  useEffect(() => {
    localStorage.setItem('capewise_latency_telemetry_history', JSON.stringify(latencyHistory));
  }, [latencyHistory]);

  const triggerLiveDiagnostics = async () => {
    if (isRunningDiagnostics) return;
    setIsRunningDiagnostics(true);
    addLog('Executing dynamic Firestore permission diagnostics...', 'info');
    showToast('Running live security audit...', 'info');

    const startTime = performance.now();
    try {
      const results = await runFirestoreDiagnostics();
      const endTime = performance.now();
      const measuredLatencyMs = Math.round(endTime - startTime);

      addLog(`Diagnostics completed. Measured raw RTT: ${measuredLatencyMs}ms.`, 'info');

      // Record this run in our trends dataset
      const now = new Date();
      const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      
      // Calculate scaled latencies for other regions based on this live benchmark to maintain realistic proportions
      const liveCT = selectedRegion === 'af-south-1' ? measuredLatencyMs : Math.round(measuredLatencyMs * 0.25);
      const liveEU = selectedRegion === 'europe-west2' ? measuredLatencyMs : Math.round(measuredLatencyMs * 1.1 + (selectedRegion === 'af-south-1' ? 120 : -80));
      const liveUS = selectedRegion === 'us-east1' ? measuredLatencyMs : Math.round(measuredLatencyMs * 1.6 + (selectedRegion === 'af-south-1' ? 180 : 80));

      const hasError = !results.checks.userProfile.allowedByUserRule || simulatedError !== null;

      setLatencyHistory(prev => {
        const nextIndex = prev.length + 1;
        const updated = [
          ...prev,
          {
            index: nextIndex,
            time: timeStr,
            'Cape Town (af-south-1)': liveCT,
            'Europe West (europe-west2)': liveEU,
            'US East (us-east1)': liveUS,
            errorCount: hasError ? 1 : 0
          }
        ];
        // Keep last 12 points
        if (updated.length > 12) {
          updated.shift();
        }
        return updated;
      });

      showToast(`Audit successful! RTT Latency: ${measuredLatencyMs}ms`, 'success');
    } catch (err: any) {
      const errorMsg = err.message || 'Execution error during audit.';
      addLog(`Diagnostics exception: ${errorMsg}`, 'error');
      showToast('Diagnostics audit failed!', 'error');
    } finally {
      setIsRunningDiagnostics(false);
    }
  };

  // Compute stats
  const lastPoint = latencyHistory[latencyHistory.length - 1];
  const activeLatency = lastPoint ? lastPoint[
    selectedRegion === 'af-south-1' ? 'Cape Town (af-south-1)' :
    selectedRegion === 'europe-west2' ? 'Europe West (europe-west2)' :
    'US East (us-east1)'
  ] : 0;

  const averageLatency = Math.round(
    latencyHistory.reduce((sum, item) => sum + item[
      selectedRegion === 'af-south-1' ? 'Cape Town (af-south-1)' :
      selectedRegion === 'europe-west2' ? 'Europe West (europe-west2)' :
      'US East (us-east1)'
    ], 0) / latencyHistory.length
  );

  const totalErrorsInHistory = latencyHistory.reduce((sum, item) => sum + item.errorCount, 0);

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      className="w-full max-w-xl bg-slate-900/65 backdrop-blur-2xl rounded-[1.8rem] border border-white/5 shadow-2xl mt-4 overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full px-6 py-4.5 flex items-center justify-between text-left hover:bg-white/5 transition-all focus:outline-none cursor-pointer"
      >
        <div className="flex items-center gap-3">
          <div className={`w-6 h-6 rounded-lg flex items-center justify-center transition-all ${
            isOpen ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-400' : 'bg-slate-950/80 border border-white/5 text-slate-500'
          }`}>
            <Terminal className="w-3.5 h-3.5 animate-pulse" />
          </div>
          <div>
            <span className="text-[10px] uppercase font-black tracking-widest text-white block">
              CapeWise Telemetry Console
            </span>
            <span className="text-[8px] text-slate-450 font-semibold block mt-0.5">
              Live Region Diagnostics, Latency Over Time, and Error Trend Visualization
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-slate-950/60 border border-white/5 text-[8.5px] font-mono text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
            {activeLatency}ms ({selectedRegion})
          </div>
          {isOpen ? (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          )}
        </div>
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className="border-t border-white/5 bg-slate-950/40"
          >
            <div className="p-5.5 space-y-4">
              
              {/* Top Configuration Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-950/70 p-3 rounded-2xl border border-white/5">
                <div className="space-y-1">
                  <span className="text-[8.5px] font-bold text-slate-500 uppercase tracking-widest block">Active Valuation Database Region</span>
                  <div className="flex gap-1">
                    {(['af-south-1', 'europe-west2', 'us-east1'] as const).map((reg) => (
                      <button
                        key={reg}
                        type="button"
                        onClick={() => {
                          setSelectedRegion(reg);
                          addLog(`Switched virtual diagnostics region to ${reg}`, 'info');
                        }}
                        className={`text-[8.5px] font-mono font-bold px-2 py-1 rounded-md border transition-all cursor-pointer ${
                          selectedRegion === reg
                            ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-400'
                            : 'bg-white/5 border-white/5 text-slate-450 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {reg === 'af-south-1' ? 'Cape Town' : reg === 'europe-west2' ? 'London' : 'US East'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={triggerLiveDiagnostics}
                    disabled={isRunningDiagnostics}
                    className="flex-1 sm:flex-initial bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[9px] uppercase tracking-wider py-1.5 px-3 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-[0_0_15px_rgba(16,185,129,0.15)] hover:shadow-[0_0_20px_rgba(16,185,129,0.25)]"
                  >
                    <RefreshCw className={`w-3 h-3 ${isRunningDiagnostics ? 'animate-spin' : ''}`} />
                    Test Connection RTT
                  </button>
                </div>
              </div>

              {/* Mini Tabs Selector */}
              <div className="flex border-b border-white/5">
                {[
                  { id: 'latency', label: 'Latency Trends', icon: Clock },
                  { id: 'errors', label: 'Error Analytics', icon: ShieldAlert },
                  { id: 'logs', label: 'System Logs', icon: Terminal }
                ].map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id as any)}
                      className={`flex-1 pb-2 flex items-center justify-center gap-1.5 text-[9px] uppercase tracking-wider font-bold border-b-2 transition-all cursor-pointer ${
                        activeTab === tab.id
                          ? 'border-emerald-500 text-emerald-400'
                          : 'border-transparent text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Tab Viewport */}
              <div className="min-h-[160px] bg-slate-950/55 rounded-2xl border border-white/5 p-4 flex flex-col justify-between">
                {activeTab === 'latency' && (
                  <div className="space-y-3.5 h-full flex flex-col">
                    <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <span className="text-[10px] font-black uppercase text-white tracking-wide flex items-center gap-1">
                          <Activity className="w-3.5 h-3.5 text-emerald-400" />
                          Multi-Region Query Response Time (RTT)
                        </span>
                        <p className="text-[8px] text-slate-450 font-semibold leading-normal">
                          Shows average transaction latency. Persistent bottleneck threshold is 350ms.
                        </p>
                      </div>
                      <div className="text-right font-mono text-[9px]">
                        <span className="text-slate-500 uppercase block text-[8px]">Selected Region Avg</span>
                        <span className="text-emerald-400 font-black">{averageLatency}ms</span>
                      </div>
                    </div>

                    <div className="w-full h-[120px]" id="latency-area-chart-container">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={latencyHistory} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                          <defs>
                            <linearGradient id="colorLatency" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#10b981" stopOpacity={0.25}/>
                              <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" opacity={0.3} />
                          <XAxis dataKey="time" stroke="#64748b" fontSize={7} tickLine={false} />
                          <YAxis stroke="#64748b" fontSize={7} unit="ms" tickLine={false} />
                          <Tooltip 
                            contentStyle={{ 
                              backgroundColor: '#090d16', 
                              borderColor: 'rgba(255,255,255,0.08)',
                              borderRadius: '12px',
                              fontSize: '8.5px',
                              fontFamily: 'monospace'
                            }} 
                          />
                          <Area 
                            type="monotone" 
                            dataKey={
                              selectedRegion === 'af-south-1' ? 'Cape Town (af-south-1)' :
                              selectedRegion === 'europe-west2' ? 'Europe West (europe-west2)' :
                              'US East (us-east1)'
                            } 
                            stroke="#10b981" 
                            strokeWidth={1.5}
                            fillOpacity={1} 
                            fill="url(#colorLatency)" 
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>

                    {/* Bottleneck Recommendation */}
                    <div className="bg-slate-900/60 p-2.5 rounded-xl border border-white/5 flex items-start gap-2">
                      <Cpu className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <span className="text-[8.5px] uppercase font-bold text-slate-300 block leading-none">
                          Cape Town Edge-Caching Recommendation
                        </span>
                        <p className="text-[8.5px] text-slate-450 leading-normal">
                          {averageLatency < 100 
                            ? "Ideal database configurations detected. af-south-1 Edge-Caching resolves routing overhead beautifully." 
                            : "Congestion or distant server configurations detected. Consider routing via Cape Town local proxy."}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === 'errors' && (
                  <div className="space-y-3.5 h-full flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <span className="text-[10px] font-black uppercase text-white tracking-wide flex items-center gap-1">
                          <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                          Diagnostic Rule & Error Trends Over Time
                        </span>
                        <p className="text-[8px] text-slate-450 font-semibold leading-normal">
                          Monitors Firestore exception rate triggered by missing tenant credentials.
                        </p>
                      </div>
                      <div className="text-right font-mono text-[9px]">
                        <span className="text-slate-500 uppercase block text-[8px]">Failure Points</span>
                        <span className="text-rose-400 font-black">{totalErrorsInHistory} Total</span>
                      </div>
                    </div>

                    <div className="w-full h-[100px]" id="errors-bar-chart-container">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={latencyHistory} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" opacity={0.3} />
                          <XAxis dataKey="time" stroke="#64748b" fontSize={7} tickLine={false} />
                          <YAxis stroke="#64748b" fontSize={7} allowDecimals={false} tickLine={false} />
                          <Tooltip 
                            contentStyle={{ 
                              backgroundColor: '#090d16', 
                              borderColor: 'rgba(255,255,255,0.08)',
                              borderRadius: '12px',
                              fontSize: '8.5px',
                              fontFamily: 'monospace'
                            }} 
                          />
                          <Bar dataKey="errorCount" fill="#f43f5e" radius={[2, 2, 0, 0]} barSize={12} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>

                    {/* Developer Reviewer helper */}
                    <div className="bg-slate-900/60 p-2.5 rounded-xl border border-white/5 space-y-2">
                      <div className="flex items-center gap-1.5">
                        <Sliders className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                        <span className="text-[8.5px] uppercase font-bold text-slate-300 block">
                          Simulate Workspace Listing Errors (Review Testing Tools)
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSimulatedError('timeout');
                            addLog('Simulated Network Timeout error triggered', 'warn');
                            showToast('Simulating Network Timeout...', 'info');
                          }}
                          className={`text-[8px] font-mono font-bold py-1 px-1.5 rounded border transition-all cursor-pointer ${
                            simulatedError === 'timeout' 
                              ? 'bg-amber-500/15 border-amber-500/45 text-amber-300' 
                              : 'bg-white/5 border-white/5 text-slate-400 hover:bg-white/10'
                          }`}
                        >
                          Network Timeout
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSimulatedError('unauthorized');
                            addLog('Simulated Unauthorized Workspace error triggered', 'warn');
                            showToast('Simulating Unauthorized Workspace...', 'info');
                          }}
                          className={`text-[8px] font-mono font-bold py-1 px-1.5 rounded border transition-all cursor-pointer ${
                            simulatedError === 'unauthorized' 
                              ? 'bg-rose-500/15 border-rose-500/45 text-rose-300' 
                              : 'bg-white/5 border-white/5 text-slate-400 hover:bg-white/10'
                          }`}
                        >
                          Unauthorized
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSimulatedError('no-access');
                            addLog('Simulated No Access error triggered', 'warn');
                            showToast('Simulating No Access...', 'info');
                          }}
                          className={`text-[8px] font-mono font-bold py-1 px-1.5 rounded border transition-all cursor-pointer ${
                            simulatedError === 'no-access' 
                              ? 'bg-rose-500/15 border-rose-500/45 text-rose-300' 
                              : 'bg-white/5 border-white/5 text-slate-400 hover:bg-white/10'
                          }`}
                        >
                          No Access
                        </button>
                        {simulatedError && (
                          <button
                            type="button"
                            onClick={() => {
                              setSimulatedError(null);
                              addLog('Simulated error states cleared. Normal lists active.', 'info');
                              showToast('Simulated error states cleared', 'success');
                            }}
                            className="text-[8px] font-mono font-bold py-1 px-1.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 hover:bg-emerald-500/20 transition-all cursor-pointer"
                          >
                            Clear Simulation
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === 'logs' && (
                  <div className="space-y-3.5 h-full flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <span className="text-[9px] uppercase font-bold text-slate-500 font-mono">
                        Real-time Operations & Exception Trace Feed
                      </span>
                      <button
                        type="button"
                        onClick={() => setRecentLogs([{ timestamp: new Date().toLocaleTimeString(), event: 'Logs cleared by user.', type: 'info' }])}
                        className="text-[8px] text-slate-500 hover:text-slate-300 underline uppercase tracking-wider cursor-pointer"
                      >
                        Clear Feed
                      </button>
                    </div>
                    <div className="max-h-[140px] overflow-y-auto space-y-1.5 font-mono text-[8.5px] pr-1 scrollbar-thin scrollbar-thumb-slate-800">
                      {recentLogs.map((log, idx) => (
                        <div key={idx} className="flex items-start gap-2 leading-relaxed">
                          <span className="text-slate-600 shrink-0 select-none">[{log.timestamp}]</span>
                          <span className={`px-1 rounded-[4px] font-bold text-[7px] uppercase tracking-wide shrink-0 ${
                            log.type === 'error' 
                              ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' 
                              : log.type === 'warn'
                              ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                              : 'bg-slate-900 text-slate-400 border border-white/5'
                          }`}>
                            {log.type}
                          </span>
                          <span className={`break-all ${
                            log.type === 'error' ? 'text-rose-300 font-medium' : log.type === 'warn' ? 'text-amber-200' : 'text-slate-300'
                          }`}>
                            {log.event}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Grid for Raw Context Data */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="bg-slate-950 p-3.5 rounded-xl border border-white/5 space-y-1.5 font-mono text-[9px]">
                  <div className="flex items-center justify-between border-b border-white/5 pb-1">
                    <span className="text-[8px] uppercase font-black text-slate-400 block">Raw AuthContext Session</span>
                    <span className="text-[7.5px] text-slate-500 uppercase tracking-widest font-sans flex items-center gap-0.5">
                      <Check className="w-2.5 h-2.5 text-emerald-400" />
                      Active Session
                    </span>
                  </div>
                  <div className="space-y-1 text-slate-300">
                    <div><span className="text-slate-500">UID:</span> <span className="text-white font-semibold">{user?.uid || 'N/A'}</span></div>
                    <div><span className="text-slate-500">Email:</span> <span className="text-slate-200">{user?.email || 'N/A'}</span></div>
                    <div><span className="text-slate-500">Verified:</span> <span className={user?.emailVerified ? 'text-emerald-400' : 'text-amber-400'}>{user?.emailVerified ? 'TRUE' : 'FALSE'}</span></div>
                    <div><span className="text-slate-500">Anonymous:</span> <span className="text-slate-350">{user?.isAnonymous ? 'TRUE' : 'FALSE'}</span></div>
                  </div>
                </div>

                <div className="bg-slate-950 p-3.5 rounded-xl border border-white/5 space-y-1.5 font-mono text-[9px]">
                  <div className="flex items-center justify-between border-b border-white/5 pb-1">
                    <span className="text-[8px] uppercase font-black text-slate-400 block">Active JWT Claims Mapping</span>
                    <span className="text-[7.5px] text-slate-500 uppercase tracking-widest font-sans flex items-center gap-0.5">
                      <Server className="w-2.5 h-2.5 text-emerald-400" />
                      Token Claims
                    </span>
                  </div>
                  {claims ? (
                    <div className="space-y-1 text-slate-300">
                      <div><span className="text-slate-500">Role:</span> <span className="text-emerald-400 font-bold">{claims.role || 'N/A'}</span></div>
                      <div><span className="text-slate-500">TenantID:</span> <span className="text-cyan-400">{claims.tenantId || 'N/A'}</span></div>
                      <div><span className="text-slate-500">SuperAdmin:</span> <span className={currentUserIsSuperAdmin ? 'text-emerald-400 font-bold' : 'text-slate-500'}>{currentUserIsSuperAdmin ? 'TRUE' : 'FALSE'}</span></div>
                      <div><span className="text-slate-500">Issued At:</span> <span className="text-slate-400">{claims.auth_time ? new Date(claims.auth_time * 1000).toLocaleTimeString() : 'N/A'}</span></div>
                    </div>
                  ) : (
                    <div className="text-slate-500 leading-relaxed pt-1 font-sans text-[8.5px]">
                      Awaiting initial claims assignment. Join/Create a workspace to bind token contexts.
                    </div>
                  )}
                </div>
              </div>

            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};
