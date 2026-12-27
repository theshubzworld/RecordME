import { sharedSilences } from '../../engine/AudioAI';
import React, { useEffect, useState } from 'react';
import {
  AudioWaveform,
  Camera,
  Captions,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  KeyRound,
  Keyboard,
  Loader2,
  MousePointer2,
  Music,
  Palette,
  ShieldAlert,
  Sparkles,
  Trash2,
  Type,
  ArrowUpRight,
  Volume2,
  VolumeX,
  Wand2,
  ZoomIn,
} from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';
import { resolveStudioGradient, STUDIO_GRADIENTS, STUDIO_SOLID_SWATCHES, VISUAL_PRESETS } from '../../../shared/presets';
import { analyzeAudioForSilences, generateSmartPacingSpeeds, generateSmartZooms } from '../../engine/AudioAI';
import { getSequenceDurationMs } from '../../engine/Compositor';
import type {
  CaptionAnimation,
  ClickEffectType,
  CursorStyleId,
  DeviceFramePreset,
  GroqWhisperModel,
  WebcamCorner,
  WebcamLayoutMode,
  ZoomEasingType,
} from '../../../shared/types';

type TabId = 'style' | 'motion' | 'camera' | 'ai';

const Toggle: React.FC<{ label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }> = ({
  label,
  checked,
  onChange,
  hint,
}) => (
  <label className="flex items-center justify-between gap-2 py-1.5 cursor-pointer group">
    <div>
      <div className="text-xs font-semibold text-slate-200 group-hover:text-white">{label}</div>
      {hint && <div className="text-[10px] text-slate-500">{hint}</div>}
    </div>
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`studio-toggle shrink-0 ${checked ? 'is-on' : ''}`}
    >
      <span className="studio-toggle-thumb" />
    </button>
  </label>
);

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step = 1, suffix = '', onChange }) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-slate-400 font-medium">{label}</span>
      <span className="font-mono text-ambercore-400 font-semibold">
        {Number.isInteger(step) ? Math.round(value) : value.toFixed(2)}
        {suffix}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="studio-slider"
    />
  </div>
);

export const InspectorSidebar: React.FC = () => {
  const [tab, setTab] = useState<TabId>('style');
  const [aiStatus, setAiStatus] = useState<string>('');
  const [silenceThreshold, setSilenceThreshold] = useState(-38);
  const [minSilenceMs, setMinSilenceMs] = useState(650);
  const [whisperExe, setWhisperExe] = useState<string>('');
  const [whisperModel, setWhisperModel] = useState<string>('');
  const [groqApiKey, setGroqApiKey] = useState<string>('');
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [groqModel, setGroqModel] = useState<GroqWhisperModel>('whisper-large-v3-turbo');
  const [groqLanguage, setGroqLanguage] = useState<string>('auto');
  const [groqPrompt, setGroqPrompt] = useState<string>('');
  const [groqAudioSource, setGroqAudioSource] = useState<'auto' | 'screen' | 'mic' | 'music'>('auto');
  const [groqBusy, setGroqBusy] = useState(false);
  const [captionStatus, setCaptionStatus] = useState<string>('');
  const [manualCaptionText, setManualCaptionText] = useState('');
  const [customPresets, setCustomPresets] = useState<
    { id: string; name: string; beautification: typeof project extends null ? never : NonNullable<typeof project>['beautification']; cursor: typeof project extends null ? never : NonNullable<typeof project>['cursor'] }[]
  >(() => {
    try {
      const raw = localStorage.getItem('recodme.customPresets');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [newPresetName, setNewPresetName] = useState('');

  const project = useEditorStore((s) => s.project);
  const currentTimeMs = useEditorStore((s) => s.currentTimeMs);
  const selected = useEditorStore((s) => s.selected);
  const selectedItems = useEditorStore((s) => s.selectedItems);
  const deleteSelectedItem = useEditorStore((s) => s.deleteSelectedItem);
  const clearSelection = useEditorStore((s) => s.clearSelection);
  const updateBeautification = useEditorStore((s) => s.updateBeautification);
  const applyVisualPreset = useEditorStore((s) => s.applyVisualPreset);
  const resetStyleToDefaults = useEditorStore((s) => s.resetStyleToDefaults);
  const clearAllZooms = useEditorStore((s) => s.clearAllZooms);
  const updateCursor = useEditorStore((s) => s.updateCursor);
  const updateKeystrokes = useEditorStore((s) => s.updateKeystrokes);
  const updateWebcam = useEditorStore((s) => s.updateWebcam);
  const updateCaptions = useEditorStore((s) => s.updateCaptions);
  const updateAudio = useEditorStore((s) => s.updateAudio);
  const updateZoom = useEditorStore((s) => s.updateZoom);
  const deleteZoom = useEditorStore((s) => s.deleteZoom);
  const replaceZooms = useEditorStore((s) => s.replaceZooms);
  const updateTrim = useEditorStore((s) => s.updateTrim);
  const deleteTrim = useEditorStore((s) => s.deleteTrim);
  const applyTrimCut = useEditorStore((s) => s.applyTrimCut);
  const addTrimBatch = useEditorStore((s) => s.addTrimBatch);
  const updateSpeed = useEditorStore((s) => s.updateSpeed);
  const deleteSpeed = useEditorStore((s) => s.deleteSpeed);
  const addSpeedBatch = useEditorStore((s) => s.addSpeedBatch);
  const updateClip = useEditorStore((s) => s.updateClip);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const trimClipStartToPlayhead = useEditorStore((s) => s.trimClipStartToPlayhead);
  const trimClipEndToPlayhead = useEditorStore((s) => s.trimClipEndToPlayhead);
  const setWaveformPeaks = useEditorStore((s) => s.setWaveformPeaks);
  const addWebcamSceneAt = useEditorStore((s) => s.addWebcamSceneAt);
  const updateWebcamScene = useEditorStore((s) => s.updateWebcamScene);
  const deleteWebcamScene = useEditorStore((s) => s.deleteWebcamScene);
  const addAnnotationAt = useEditorStore((s) => s.addAnnotationAt);
  const updateAnnotation = useEditorStore((s) => s.updateAnnotation);
  const deleteAnnotation = useEditorStore((s) => s.deleteAnnotation);
  const duplicateSelected = useEditorStore((s) => s.duplicateSelected);
  const setSelected = useEditorStore((s) => s.setSelected);
  const mutateProject = useEditorStore((s) => s.mutateProject);
  const setCaptionCues = useEditorStore((s) => s.setCaptionCues);
  const toggleCaptionDeleted = useEditorStore((s) => s.toggleCaptionDeleted);
  const updateCaptionText = useEditorStore((s) => s.updateCaptionText);
  const setCurrentTimeMs = useEditorStore((s) => s.setCurrentTimeMs);

  // Load saved Groq API key & preferred model from persistent app settings
  useEffect(() => {
    window.recodme
      .getAppSettings()
      .then((res) => {
        if (res?.settings?.groqApiKey) setGroqApiKey(res.settings.groqApiKey);
        if (res?.settings?.groqWhisperModel) setGroqModel(res.settings.groqWhisperModel);
      })
      .catch(() => {});
  }, []);

  // Auto-focus matching inspector tab when user clicks an element on canvas/timeline
  useEffect(() => {
    if (selected?.kind === 'annotation' || selected?.kind === 'webcamScene') setTab('camera');
    else if (selected?.kind === 'zoom' || selected?.kind === 'speed' || selected?.kind === 'trim' || selected?.kind === 'clip') {
      setTab('motion');
    }
  }, [selected?.kind, selected?.id]);

  if (!project) return null;

  const selectedZoom =
    selected?.kind === 'zoom' ? project.zoomRegions.find((z) => z.id === selected.id) : null;
  const selectedSpeed =
    selected?.kind === 'speed' ? project.speedRegions.find((sp) => sp.id === selected.id) : null;
  const selectedTrim =
    selected?.kind === 'trim' ? project.trimRegions.find((t) => t.id === selected.id) : null;
  const selectedClip =
    selected?.kind === 'clip' ? project.clips.find((c) => c.id === selected.id) : null;
  const selectedAnnotation =
    selected?.kind === 'annotation' ? project.annotations.find((a) => a.id === selected.id) : null;
  const selectedWebcamScene =
    selected?.kind === 'webcamScene' ? project.webcamScenes.find((w) => w.id === selected.id) : null;

  async function handleRunSilenceRemoval() {
    if (!project) return;
    setAiStatus('Scanning audio waveform for silences…');
    try {
      const sources = [];
      if (project.media.micFile && !project.audio.micMuted && project.audio.micVolume > 0)
        sources.push(project.media.micFile);
      if (!project.audio.systemMuted && project.audio.systemVolume > 0 && project.media.hasSystemAudio !== false)
        sources.push(project.media.screenFile);
      if (!sources.length) { setAiStatus('No enabled audio track to analyze'); return; }
      const scans = [];
      for (const source of sources) {
        scans.push(await analyzeAudioForSilences(window.recodme.getMediaUrl(source), {
          thresholdDb: silenceThreshold, minSilenceMs,
        }));
        if (useEditorStore.getState().project !== project) return;
      }
      const trimRegions = sharedSilences(scans.map(scan=>scan.trimRegions), project.clips);
      const res = { trimRegions, totalRemovedMs: trimRegions.reduce((n,cut)=>n+cut.endMs-cut.startMs,0) };
      if (!trimRegions.length) { setAiStatus('No shared silences found. Existing cuts unchanged.'); return; }
      if (!confirm('Cut ' + (res.totalRemovedMs/1000).toFixed(1) + ' seconds silent across enabled voice and desktop tracks? This removes picture and sound in those sections.')) {
        setAiStatus('No cuts applied'); return;
      }
      setWaveformPeaks(scans[0].waveformPeaks);
      addTrimBatch(res.trimRegions);
      const sec = (res.totalRemovedMs / 1000).toFixed(1);
      setAiStatus(
        res.trimRegions.length > 0
          ? `Cut ${res.trimRegions.length} silences (${sec}s saved)`
          : 'No long silences detected at this threshold'
      );
    } catch {
      setAiStatus('No decodable audio track found in this recording');
    }
  }

  function handleAutoZoomSuggest() {
    if (!project) return;
    const zooms = generateSmartZooms(project.telemetry, project.media.durationMs);
    if (zooms.length === 0) {
      setAiStatus(
        'No recorded cursor clicks/dwells found. Smart Zooms use Recordme recording telemetry — for imported videos, Alt+Click on preview to add zooms.'
      );
      return;
    }
    replaceZooms(zooms);
    setAiStatus(`Generated ${zooms.length} smart zoom regions from clicks & dwells`);
  }

  function handleSmartPacing() {
    if (!project) return;
    const speeds = generateSmartPacingSpeeds(project.telemetry, project.media.durationMs);
    if (speeds.length > 0) {
      addSpeedBatch(speeds);
      setAiStatus(`Added ${speeds.length} automatic 2× speed-up regions`);
    } else {
      setAiStatus(
        'No long typing stretches found (Smart 2× Pacing speeds up recorded keyboard typing bursts).'
      );
    }
  }

  async function handleSaveGroqKeyOnly(nextKey: string, nextModel: GroqWhisperModel = groqModel) {
    try {
      await window.recodme.updateAppSettings({
        groqApiKey: nextKey.trim(),
        groqWhisperModel: nextModel,
      });
    } catch {
      // ignore
    }
  }

  async function handleRunGroqWhisper() {
    if (!project || groqBusy) return;
    const trimmedKey = groqApiKey.trim();
    if (!trimmedKey) {
      setCaptionStatus('Paste your Groq API key first (free key at console.groq.com/keys).');
      return;
    }

    let audioPath = project.media.screenFile;
    if (groqAudioSource === 'mic' && project.media.micFile) {
      audioPath = project.media.micFile;
    } else if (groqAudioSource === 'music' && project.audio.musicPath) {
      audioPath = project.audio.musicPath;
    } else if (groqAudioSource === 'auto') {
      // For recordings with a mic track, prefer mic unless muted; otherwise transcribe the video/system audio (great for songs/reels!)
      audioPath =
        project.media.micFile && !project.audio.micMuted
          ? project.media.micFile
          : project.media.screenFile;
    }

    if (!confirm('Send the entire selected source audio to Groq for transcription? This includes sections cut or muted in Studio.')) return;
    setGroqBusy(true);
    setCaptionStatus('Extracting audio & transcribing with Groq Whisper…');
    try {
      const res = await window.recodme.runGroqWhisper({
        audioPath,
        apiKey: trimmedKey,
        model: groqModel,
        language: groqLanguage,
        prompt: groqPrompt.trim() || undefined,
        maxWordsPerCue: project.beautification.aspectRatio === '9:16' ? 4 : 6,
      });
      if (!res.ok) {
        setCaptionStatus(res.error || 'Groq Whisper transcription failed.');
        return;
      }
      if (useEditorStore.getState().project !== project) return;
      setCaptionCues(res.cues);
      if (!project.captions.enabled) {
        updateCaptions({ enabled: true });
      }
      const sec = (res.elapsedMs / 1000).toFixed(1);
      const langTag = res.detectedLanguage ? ` • ${res.detectedLanguage}` : '';
      setCaptionStatus(`Generated ${res.cues.length} word-synced lines in ${sec}s${langTag}`);
    } catch (err) {
      setCaptionStatus(err instanceof Error ? err.message : 'Groq Whisper request failed');
    } finally {
      setGroqBusy(false);
    }
  }

  async function handleExportSrt() {
    if (!project || project.captionCues.length === 0) return;
    const saved = await window.recodme.exportCaptionsSrt({
      baseName: project.name,
      cues: project.captionCues,
    });
    if (saved) {
      setCaptionStatus(`Saved SRT: ${saved.split(/[\\/]/).pop()}`);
    }
  }

  async function handleRunWhisper() {
    if (!project) return;
    let exe = whisperExe;
    let model = whisperModel;
    if (!exe) {
      const picked = await window.recodme.pickWhisperBinary();
      if (!picked) return;
      exe = picked;
      setWhisperExe(picked);
    }
    if (!model) {
      const pickedM = await window.recodme.pickWhisperModel();
      if (!pickedM) return;
      model = pickedM;
      setWhisperModel(pickedM);
    }
    setCaptionStatus('Running local Whisper.cpp transcription…');
    try {
      const audioPath = project.media.micFile || project.media.screenFile;
      const cues = await window.recodme.runWhisperCaptions({
        audioPath,
        whisperExePath: exe,
        modelPath: model,
      });
      if (useEditorStore.getState().project !== project) return;
      setCaptionCues(cues);
      setCaptionStatus(`Transcribed ${cues.length} caption cues locally`);
    } catch (err) {
      setCaptionStatus(err instanceof Error ? err.message : 'Local Whisper failed');
    }
  }

  function handleAddManualCue() {
    if (!project || !manualCaptionText.trim()) return;
    const text = manualCaptionText.trim();
    const totalDur = getSequenceDurationMs(project);
    const startMs = Math.max(0, Math.min(Math.max(0, totalDur - 400), Math.round(currentTimeMs)));
    const endMs = Math.min(totalDur, startMs + 2600);
    const wordsRaw = text.split(/\s+/);
    const step = (endMs - startMs) / Math.max(1, wordsRaw.length);
    const cue = {
      id: `cap-${Date.now()}`,
      startMs,
      endMs,
      text,
      words: wordsRaw.map((word, i) => ({
        word,
        startMs: Math.round(startMs + i * step),
        endMs: Math.round(startMs + (i + 1) * step),
      })),
    };
    setCaptionCues([...project.captionCues, cue].sort((a, b) => a.startMs - b.startMs));
    setManualCaptionText('');
  }

  function handleCustomImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      updateBeautification({
        backgroundType: 'image',
        customImageDataUrl: String(reader.result || ''),
      });
    };
    reader.readAsDataURL(file);
  }

  const tabs: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: 'style', label: 'Style', icon: <Palette className="w-3.5 h-3.5" /> },
    { id: 'motion', label: 'Zoom', icon: <ZoomIn className="w-3.5 h-3.5" /> },
    { id: 'camera', label: 'Layers', icon: <Camera className="w-3.5 h-3.5" /> },
    { id: 'ai', label: 'AI & Audio', icon: <Sparkles className="w-3.5 h-3.5" /> },
  ];

  return (
    <aside className="w-[332px] shrink-0 border-l border-white/[0.08] bg-obsidian-900 flex flex-col min-h-0">
      {/* Segmented Tab Bar */}
      <div className="p-2.5 border-b border-white/[0.07]">
        <div className="grid grid-cols-4 gap-1 bg-obsidian-950 p-1 rounded-xl border border-white/5">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-lg text-[10px] font-bold transition ${
                tab === t.id
                  ? 'bg-ambercore-500 text-white shadow-amberGlow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Multi-Selection Contextual Bar */}
      {selectedItems.length > 1 && (
        <div className="mx-3 mt-2.5 px-3 py-2 rounded-xl bg-ambercore-500/15 border border-ambercore-500/40 flex items-center justify-between gap-2">
          <div className="text-[11px] font-bold text-ambercore-400">
            {selectedItems.length} timeline items selected
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={deleteSelectedItem}
              className="px-2 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-[10px] font-bold text-red-400"
            >
              Delete All
            </button>
            <button
              onClick={clearSelection}
              className="px-2 py-1 rounded-lg bg-obsidian-800 border border-white/10 text-[10px] font-semibold text-slate-300"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {tab === 'style' && (
          <>
            {/* 1-Click Visual Presets + Custom Saved Presets */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Studio Presets
                </h3>
                <button
                  onClick={resetStyleToDefaults}
                  title="Reset style & cursor back to Owlio defaults"
                  className="text-[10px] font-bold text-slate-400 hover:text-ambercore-300 transition"
                >
                  Reset Style
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {VISUAL_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    onClick={() => applyVisualPreset(preset)}
                    className="group text-left p-2 rounded-xl studio-card hover:border-ambercore-500/60 transition"
                  >
                    <div
                      className="h-9 rounded-lg mb-1.5 border border-white/10"
                      style={{ background: preset.previewGradient }}
                    />
                    <div className="text-[11px] font-bold text-slate-100 group-hover:text-ambercore-300 truncate">
                      {preset.name}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">{preset.tagline}</div>
                  </button>
                ))}
              </div>

              {/* Save & Manage Custom Presets */}
              <div className="pt-1 space-y-1.5">
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="Save current look as preset…"
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-[11px] text-slate-200 outline-none focus:border-ambercore-500"
                  />
                  <button
                    onClick={() => {
                      const label = newPresetName.trim();
                      if (!label || !project) return;
                      const next = [
                        ...customPresets,
                        {
                          id: `custom-${Date.now()}`,
                          name: label,
                          beautification: { ...project.beautification },
                          cursor: { ...project.cursor },
                        },
                      ];
                      setCustomPresets(next);
                      localStorage.setItem('recodme.customPresets', JSON.stringify(next));
                      setNewPresetName('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-obsidian-800 hover:bg-ambercore-500 hover:text-white border border-white/10 text-[11px] font-bold text-ambercore-300 transition"
                  >
                    Save
                  </button>
                </div>

                {customPresets.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {customPresets.map((cp) => (
                      <div
                        key={cp.id}
                        className="flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-ambercore-500/10 border border-ambercore-500/35 text-[11px] font-semibold text-ambercore-200"
                      >
                        <button
                          onClick={() =>
                            applyVisualPreset({
                              id: cp.id,
                              name: cp.name,
                              tagline: '',
                              previewGradient: '',
                              beautification: cp.beautification,
                              cursor: cp.cursor,
                            })
                          }
                          className="hover:text-white"
                        >
                          {cp.name}
                        </button>
                        <button
                          onClick={() => {
                            const next = customPresets.filter((x) => x.id !== cp.id);
                            setCustomPresets(next);
                            localStorage.setItem('recodme.customPresets', JSON.stringify(next));
                          }}
                          title="Delete custom preset"
                          className="p-0.5 text-ambercore-400/70 hover:text-red-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Background Type & Swatches */}
            <section className="space-y-3 pt-3 border-t border-white/[0.06]">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Background
              </h3>
              <div className="grid grid-cols-4 gap-1 bg-obsidian-950 p-1 rounded-lg">
                {(['gradient', 'aurora', 'solid', 'image'] as const).map((bgType) => (
                  <button
                    key={bgType}
                    onClick={() => updateBeautification({ backgroundType: bgType })}
                    className={`py-1.5 rounded-md text-[11px] font-semibold capitalize transition ${
                      project.beautification.backgroundType === bgType
                        ? 'bg-obsidian-700 text-ambercore-400'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {bgType}
                  </button>
                ))}
              </div>

              {(project.beautification.backgroundType === 'gradient' ||
                project.beautification.backgroundType === 'aurora') && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-slate-400">Active Palette</span>
                    <span className="font-semibold text-ambercore-400">
                      {resolveStudioGradient(project.beautification.gradientId).name}
                    </span>
                  </div>
                  {(
                    [
                      ['vibrant', 'Vibrant Mesh'],
                      ['pastel', 'Editorial Light'],
                      ['dark', 'Deep Studio'],
                    ] as const
                  ).map(([grp, label]) => (
                    <div key={grp} className="space-y-1">
                      <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500">{label}</div>
                      <div className="grid grid-cols-5 gap-1.5">
                        {STUDIO_GRADIENTS.filter((g) => g.group === grp).map((g) => {
                          const active = resolveStudioGradient(project.beautification.gradientId).id === g.id;
                          return (
                            <button
                              key={g.id}
                              title={g.name}
                              onClick={() => updateBeautification({ gradientId: g.id })}
                              style={{ background: g.css }}
                              className={`h-8 rounded-lg border transition ${
                                active
                                  ? 'border-ambercore-400 ring-2 ring-ambercore-500/45 scale-105'
                                  : 'border-white/15 hover:scale-105'
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {project.beautification.backgroundType === 'solid' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-4 gap-1.5">
                    {STUDIO_SOLID_SWATCHES.map((sw) => {
                      const active = project.beautification.solidColor?.toLowerCase() === sw.color.toLowerCase();
                      return (
                        <button
                          key={sw.color}
                          title={sw.name}
                          onClick={() => updateBeautification({ solidColor: sw.color })}
                          style={{ backgroundColor: sw.color }}
                          className={`h-7 rounded-md border transition ${
                            active
                              ? 'border-ambercore-400 ring-2 ring-ambercore-500/45 scale-105'
                              : 'border-white/20 hover:scale-105'
                          }`}
                        />
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      value={project.beautification.solidColor}
                      onChange={(e) => updateBeautification({ solidColor: e.target.value })}
                      className="w-10 h-8 rounded-lg bg-transparent border border-white/15 cursor-pointer"
                    />
                    <span className="font-mono text-xs text-slate-300 uppercase">
                      {project.beautification.solidColor}
                    </span>
                  </div>
                </div>
              )}

              {project.beautification.backgroundType === 'image' && (
                <label className="flex items-center justify-center gap-2 py-3 px-3 rounded-xl border border-dashed border-white/20 hover:border-ambercore-500/60 text-xs font-semibold text-slate-300 cursor-pointer transition">
                  <ImageIcon className="w-4 h-4 text-ambercore-400" />
                  Upload PNG / JPG / WebP Wallpaper
                  <input type="file" accept="image/*" onChange={handleCustomImageUpload} className="hidden" />
                </label>
              )}
            </section>

            {/* Browser & Device Frame */}
            <section className="space-y-3 pt-3 border-t border-white/[0.06]">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Device & Browser Frame
              </h3>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['none', 'None'],
                    ['macos-dark', 'macOS Dark'],
                    ['browser-minimal', 'Browser Bar'],
                    ['obsidian-bezel', 'Obsidian Gold'],
                    ['studio-phone', 'Phone Frame'],
                  ] as [DeviceFramePreset, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => updateBeautification({ deviceFrame: id })}
                    className={`px-2.5 py-2 rounded-lg text-xs font-semibold border transition ${
                      project.beautification.deviceFrame === id
                        ? 'bg-ambercore-500/15 border-ambercore-500 text-ambercore-300'
                        : 'bg-obsidian-950 border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {(project.beautification.deviceFrame === 'macos-dark' ||
                project.beautification.deviceFrame === 'browser-minimal') && (
                <input
                  type="text"
                  value={project.beautification.deviceFrameTitle}
                  onChange={(e) => updateBeautification({ deviceFrameTitle: e.target.value })}
                  placeholder="Window title or URL…"
                  className="w-full px-3 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs text-slate-200 focus:border-ambercore-500 outline-none"
                />
              )}
            </section>

            {/* Framing & Depth */}
            <section className="space-y-3 pt-3 border-t border-white/[0.06]">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Framing & Depth
              </h3>
              <SliderRow
                label="Padding"
                value={project.beautification.padding}
                min={0}
                max={160}
                suffix="px"
                onChange={(padding) => updateBeautification({ padding })}
              />
              <SliderRow
                label="Corner Radius"
                value={project.beautification.borderRadius}
                min={0}
                max={44}
                suffix="px"
                onChange={(borderRadius) => updateBeautification({ borderRadius })}
              />
              <SliderRow
                label="Drop Shadow"
                value={project.beautification.shadowIntensity}
                min={0}
                max={1}
                step={0.05}
                onChange={(shadowIntensity) => updateBeautification({ shadowIntensity })}
              />
              <Toggle
                label="3D Perspective Tilt"
                hint="Subtle Apple-style tilt during zooms"
                checked={project.beautification.perspectiveTilt3D}
                onChange={(perspectiveTilt3D) => updateBeautification({ perspectiveTilt3D })}
              />
              <Toggle
                label="Zoom Motion Blur"
                hint="Smooth optical blur during camera moves"
                checked={project.beautification.zoomMotionBlur}
                onChange={(zoomMotionBlur) => updateBeautification({ zoomMotionBlur })}
              />
            </section>
          </>
        )}

        {tab === 'motion' && (
          <>
            {/* Selected Speed Region Inspector */}
            {selectedSpeed && (
              <section className="p-3 rounded-xl studio-card space-y-3 border-sky-500/45">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-sky-300">
                    Speed Region ({selectedSpeed.rate}×)
                  </span>
                  <button
                    onClick={() => deleteSpeed(selectedSpeed.id)}
                    title="Delete speed region"
                    className="p-1 rounded text-red-400 hover:bg-red-500/15"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {[0.25, 0.5, 0.75, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 6, 8].map((r) => (
                    <button
                      key={r}
                      onClick={() => updateSpeed(selectedSpeed.id, { rate: r })}
                      className={`py-1 rounded text-[10px] font-bold transition ${
                        Math.abs(selectedSpeed.rate - r) < 0.01
                          ? 'bg-sky-500 text-white'
                          : 'bg-obsidian-950 text-slate-400 hover:text-white border border-white/10'
                      }`}
                    >
                      {r}×
                    </button>
                  ))}
                </div>
                <SliderRow
                  label="Custom Speed"
                  value={selectedSpeed.rate}
                  min={0.25}
                  max={8}
                  step={0.05}
                  suffix="×"
                  onChange={(rate) => updateSpeed(selectedSpeed.id, { rate })}
                />
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-400">
                    {((selectedSpeed.endMs - selectedSpeed.startMs) / 1000).toFixed(1)}s →{' '}
                    <strong className="text-sky-300">
                      {((selectedSpeed.endMs - selectedSpeed.startMs) / selectedSpeed.rate / 1000).toFixed(1)}s
                    </strong>
                  </span>
                  <input
                    type="number"
                    min={0.25}
                    max={8}
                    step={0.1}
                    value={selectedSpeed.rate}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isFinite(val)) updateSpeed(selectedSpeed.id, { rate: val });
                    }}
                    className="w-16 px-2 py-0.5 rounded bg-obsidian-950 border border-white/15 text-right font-mono text-xs text-white"
                  />
                </div>
                <Toggle
                  label="Mute audio during speed-up"
                  hint="Silence narration/mic & system sound while fast-forwarding waits"
                  checked={Boolean(selectedSpeed.muteAudio)}
                  onChange={(muteAudio) => updateSpeed(selectedSpeed.id, { muteAudio })}
                />
              </section>
            )}

            {/* Selected Trim Cut Inspector */}
            {selectedTrim && (
              <section className="p-3 rounded-xl studio-card space-y-2.5 border-red-500/45">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-red-300">
                    Cut Segment ({((selectedTrim.endMs - selectedTrim.startMs) / 1000).toFixed(2)}s)
                  </span>
                  <button
                    onClick={() => deleteTrim(selectedTrim.id)}
                    title="Remove cut segment"
                    className="p-1 rounded text-red-400 hover:bg-red-500/15"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <label className="space-y-1">
                    <span className="text-slate-400">Start (s)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={(selectedTrim.startMs / 1000).toFixed(2)}
                      onChange={(e) => {
                        const ms = Math.round(parseFloat(e.target.value) * 1000);
                        if (Number.isFinite(ms) && ms < selectedTrim.endMs - 200) {
                          updateTrim(selectedTrim.id, { startMs: Math.max(0, ms) });
                        }
                      }}
                      className="w-full px-2 py-1 rounded bg-obsidian-950 border border-white/15 font-mono text-xs text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-400">End (s)</span>
                    <input
                      type="number"
                      min={0.2}
                      step={0.1}
                      value={(selectedTrim.endMs / 1000).toFixed(2)}
                      onChange={(e) => {
                        const ms = Math.round(parseFloat(e.target.value) * 1000);
                        if (Number.isFinite(ms) && ms > selectedTrim.startMs + 200) {
                          updateTrim(selectedTrim.id, { endMs: ms });
                        }
                      }}
                      className="w-full px-2 py-1 rounded bg-obsidian-950 border border-white/15 font-mono text-xs text-white"
                    />
                  </label>
                </div>
                <button
                  onClick={() => applyTrimCut(selectedTrim.id)}
                  className="w-full py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-200 text-xs font-bold transition"
                >
                  Apply Cut &amp; Ripple Timeline
                </button>
              </section>
            )}

            {/* Selected Video Clip Inspector */}
            {selectedClip && (
              <section className="p-3 rounded-xl studio-card space-y-2.5 border-ambercore-500/45">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-ambercore-300">
                    {selectedClip.label || 'Video Clip'} ({((selectedClip.sourceEndMs - selectedClip.sourceStartMs) / 1000).toFixed(2)}s)
                  </span>
                  {project.clips.length > 1 && (
                    <button
                      onClick={() => deleteClip(selectedClip.id)}
                      title="Delete clip"
                      className="p-1 rounded text-red-400 hover:bg-red-500/15"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => trimClipStartToPlayhead(currentTimeMs)}
                    className="py-1.5 rounded-lg bg-obsidian-950 hover:bg-obsidian-800 border border-white/10 text-[11px] font-bold text-slate-200"
                  >
                    Trim Start Here ([)
                  </button>
                  <button
                    onClick={() => trimClipEndToPlayhead(currentTimeMs)}
                    className="py-1.5 rounded-lg bg-obsidian-950 hover:bg-obsidian-800 border border-white/10 text-[11px] font-bold text-slate-200"
                  >
                    Trim End Here (])
                  </button>
                </div>
                <Toggle
                  label="Mute Clip Audio"
                  checked={Boolean(selectedClip.muted)}
                  onChange={(muted) => updateClip(selectedClip.id, { muted })}
                />
              </section>
            )}

            {/* Selected Zoom Inspector */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Smart Zoom
                </h3>
                <div className="flex items-center gap-1.5">
                  {project.zoomRegions.length > 0 && (
                    <button
                      onClick={clearAllZooms}
                      title="Clear all zoom regions"
                      className="px-2 py-1 rounded-lg bg-obsidian-950 border border-white/10 text-slate-400 hover:text-red-400 hover:border-red-500/40 text-[10px] font-bold transition"
                    >
                      Clear ({project.zoomRegions.length})
                    </button>
                  )}
                  <button
                    onClick={handleAutoZoomSuggest}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-ambercore-500/15 border border-ambercore-500/50 text-ambercore-300 text-[11px] font-bold hover:bg-ambercore-500/25"
                  >
                    <Wand2 className="w-3 h-3" /> Auto-Zoom
                  </button>
                </div>
              </div>

              {selectedZoom ? (
                <div className="p-3 rounded-xl studio-card space-y-3 border-ambercore-500/40">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-ambercore-400">Selected Zoom Region</span>
                    <button
                      onClick={() => deleteZoom(selectedZoom.id)}
                      className="p-1 rounded text-red-400 hover:bg-red-500/15"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <SliderRow
                    label="Zoom Intensity"
                    value={selectedZoom.scale}
                    min={1.2}
                    max={3.4}
                    step={0.05}
                    suffix="×"
                    onChange={(scale) => updateZoom(selectedZoom.id, { scale })}
                  />
                  <SliderRow
                    label="Zoom-In Duration"
                    value={selectedZoom.inDurationMs}
                    min={120}
                    max={1100}
                    step={20}
                    suffix="ms"
                    onChange={(inDurationMs) => updateZoom(selectedZoom.id, { inDurationMs })}
                  />
                  <SliderRow
                    label="Focus X"
                    value={selectedZoom.focusX}
                    min={0.05}
                    max={0.95}
                    step={0.01}
                    onChange={(focusX) => updateZoom(selectedZoom.id, { focusX })}
                  />
                  <SliderRow
                    label="Focus Y"
                    value={selectedZoom.focusY}
                    min={0.05}
                    max={0.95}
                    step={0.01}
                    onChange={(focusY) => updateZoom(selectedZoom.id, { focusY })}
                  />
                  <div className="grid grid-cols-5 gap-1">
                    {(['smooth', 'snappy', 'glide', 'spring', 'linear'] as ZoomEasingType[]).map((e) => (
                      <button
                        key={e}
                        onClick={() => updateZoom(selectedZoom.id, { easing: e })}
                        className={`py-1 rounded text-[10px] font-bold capitalize ${
                          selectedZoom.easing === e
                            ? 'bg-ambercore-500 text-white'
                            : 'bg-obsidian-950 text-slate-400'
                        }`}
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                  <Toggle
                    label="Follow Cursor Inside Zoom"
                    checked={selectedZoom.followCursor}
                    onChange={(followCursor) => updateZoom(selectedZoom.id, { followCursor })}
                  />
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-obsidian-950/70 border border-white/5 text-[11px] text-slate-400">
                  Select a gold Zoom bar on the timeline or use <strong className="text-ambercore-400">Click-to-Zoom</strong> on the preview to edit intensity, easing & focus.
                </div>
              )}
            </section>

            {/* Cursor Enhancement */}
            <section className="space-y-3 pt-3 border-t border-white/[0.06]">
              <div className="flex items-center gap-2">
                <MousePointer2 className="w-3.5 h-3.5 text-ambercore-400" />
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Cursor Enhancement
                </h3>
              </div>
              <Toggle
                label="Show Enhanced Cursor"
                checked={project.cursor.show}
                onChange={(show) => updateCursor({ show })}
              />
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['obsidian-gold', 'Owlio Gold'],
                    ['studio-classic', 'Classic'],
                    ['amber-pointer', 'Amber'],
                    ['glass-halo', 'Glass Ring'],
                    ['minimal-dot', 'Dot'],
                    ['precision-cross', 'Crosshair'],
                  ] as [CursorStyleId, string][]
                ).map(([style, label]) => (
                  <button
                    key={style}
                    onClick={() => updateCursor({ style })}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition ${
                      project.cursor.style === style
                        ? 'bg-ambercore-500/15 border-ambercore-500 text-ambercore-300'
                        : 'bg-obsidian-950 border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <SliderRow
                label="Cursor Size"
                value={project.cursor.size}
                min={0.6}
                max={2.4}
                step={0.05}
                suffix="×"
                onChange={(size) => updateCursor({ size })}
              />
              <SliderRow
                label="Spring Smoothing"
                value={project.cursor.smoothing}
                min={0}
                max={1}
                step={0.05}
                onChange={(smoothing) => updateCursor({ smoothing })}
              />
              <SliderRow
                label="Motion Sway"
                value={project.cursor.sway}
                min={0}
                max={1}
                step={0.05}
                onChange={(sway) => updateCursor({ sway })}
              />
              <SliderRow
                label="Hide When Idle (0 = Never)"
                value={project.cursor.hideIdleMs}
                min={0}
                max={6000}
                step={500}
                suffix="ms"
                onChange={(hideIdleMs) => updateCursor({ hideIdleMs })}
              />

              <div className="space-y-1.5">
                <span className="text-[11px] text-slate-400 font-medium">Click Animation</span>
                <div className="grid grid-cols-4 gap-1">
                  {(['ripple', 'echo', 'spotlight', 'none'] as ClickEffectType[]).map((eff) => (
                    <button
                      key={eff}
                      onClick={() => updateCursor({ clickEffect: eff })}
                      className={`py-1.5 rounded-lg text-[11px] font-semibold capitalize ${
                        project.cursor.clickEffect === eff
                          ? 'bg-ambercore-500 text-white'
                          : 'bg-obsidian-950 text-slate-400'
                      }`}
                    >
                      {eff}
                    </button>
                  ))}
                </div>
              </div>
              <Toggle
                label="Click Bounce Punch"
                checked={project.cursor.clickBounce}
                onChange={(clickBounce) => updateCursor({ clickBounce })}
              />
              <Toggle
                label="Cursor Spotlight Halo"
                checked={project.cursor.spotlightHalo}
                onChange={(spotlightHalo) => updateCursor({ spotlightHalo })}
              />
            </section>

            {/* Keystroke HUD Overlay */}
            <section className="space-y-3 pt-3 border-t border-white/[0.06]">
              <div className="flex items-center gap-2">
                <Keyboard className="w-3.5 h-3.5 text-ambercore-400" />
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Keystroke HUD Overlay
                </h3>
              </div>
              <p className="text-[10px] text-slate-400">New recordings keep shortcuts only. All also shows typing in older projects.</p>
              <div className="grid grid-cols-3 gap-1 bg-obsidian-950 p-1 rounded-lg">
                {(['shortcuts', 'all', 'off'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => updateKeystrokes({ mode: m })}
                    className={`py-1.5 rounded-md text-[11px] font-semibold capitalize ${
                      project.keystrokes.mode === m
                        ? 'bg-ambercore-500 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <SliderRow
                label="Badge Scale"
                value={project.keystrokes.scale}
                min={0.7}
                max={1.6}
                step={0.05}
                suffix="×"
                onChange={(scale) => updateKeystrokes({ scale })}
              />
            </section>
          </>
        )}

        {tab === 'camera' && (
          <>
            {/* Annotations & Privacy Blur at the TOP — works on every recorded & imported video */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Annotations & Privacy Redaction
                </h3>
                {project.annotations.length > 0 && (
                  <span className="text-[10px] font-mono text-ambercore-400 font-semibold">
                    {project.annotations.length}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={() => addAnnotationAt(currentTimeMs, 'text')}
                  className="flex flex-col items-center gap-1 py-2 rounded-xl studio-card hover:border-ambercore-500/60 text-[11px] font-semibold transition"
                >
                  <Type className="w-4 h-4 text-ambercore-400" /> + Text
                </button>
                <button
                  onClick={() => addAnnotationAt(currentTimeMs, 'arrow')}
                  className="flex flex-col items-center gap-1 py-2 rounded-xl studio-card hover:border-ambercore-500/60 text-[11px] font-semibold transition"
                >
                  <ArrowUpRight className="w-4 h-4 text-ambercore-400" /> + Arrow
                </button>
                <button
                  onClick={() => addAnnotationAt(currentTimeMs, 'blur')}
                  className="flex flex-col items-center gap-1 py-2 rounded-xl studio-card hover:border-ambercore-500/60 text-[11px] font-semibold transition"
                >
                  <ShieldAlert className="w-4 h-4 text-ambercore-400" /> + Blur
                </button>
              </div>

              {/* Selected Annotation Full Editor */}
              {selectedAnnotation && (
                <div className="p-3 rounded-xl studio-card space-y-2.5 border-ambercore-500/50">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-ambercore-300 capitalize">
                      Edit {selectedAnnotation.type}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => duplicateSelected()}
                        className="px-2 py-0.5 rounded bg-obsidian-700 text-[10px] font-semibold text-slate-200 hover:text-white"
                      >
                        Duplicate
                      </button>
                      <button
                        onClick={() => deleteAnnotation(selectedAnnotation.id)}
                        title="Delete layer (Del)"
                        className="p-1 text-red-400 hover:bg-red-500/15 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Drag or pull any of the 8 handles directly on the preview to move/resize.
                  </p>

                  {selectedAnnotation.type === 'text' && (
                    <>
                      <input
                        type="text"
                        value={selectedAnnotation.text || ''}
                        onChange={(e) => updateAnnotation(selectedAnnotation.id, { text: e.target.value })}
                        placeholder="Callout text…"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs text-white outline-none focus:border-ambercore-500"
                      />
                      <SliderRow
                        label="Font Size"
                        value={selectedAnnotation.fontSize ?? 26}
                        min={14}
                        max={64}
                        suffix="px"
                        onChange={(fontSize) => updateAnnotation(selectedAnnotation.id, { fontSize })}
                      />
                      <div className="grid grid-cols-2 gap-1 bg-obsidian-950 p-1 rounded-lg">
                        {(
                          [
                            ['rgba(10, 12, 18, 0.88)', 'Dark Pill'],
                            ['transparent', 'No Box'],
                          ] as const
                        ).map(([bg, lbl]) => {
                          const active =
                            bg === 'transparent'
                              ? selectedAnnotation.backgroundColor === 'transparent'
                              : selectedAnnotation.backgroundColor !== 'transparent';
                          return (
                            <button
                              key={lbl}
                              onClick={() => updateAnnotation(selectedAnnotation.id, { backgroundColor: bg })}
                              className={`py-1 rounded text-[10px] font-bold transition ${
                                active ? 'bg-ambercore-500 text-white' : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              {lbl}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {selectedAnnotation.type === 'arrow' && (
                    <>
                      <SliderRow
                        label="Arrow Direction"
                        value={selectedAnnotation.arrowAngle ?? -35}
                        min={-180}
                        max={180}
                        step={5}
                        suffix="°"
                        onChange={(arrowAngle) => updateAnnotation(selectedAnnotation.id, { arrowAngle })}
                      />
                      <div className="grid grid-cols-4 gap-1">
                        {(
                          [
                            [-45, '↗ NE'],
                            [45, '↘ SE'],
                            [135, '↙ SW'],
                            [-135, '↖ NW'],
                          ] as const
                        ).map(([deg, lbl]) => (
                          <button
                            key={deg}
                            onClick={() => updateAnnotation(selectedAnnotation.id, { arrowAngle: deg })}
                            className={`py-1 rounded-md text-[10px] font-bold border transition ${
                              (selectedAnnotation.arrowAngle ?? -35) === deg
                                ? 'bg-ambercore-500 text-white border-ambercore-400'
                                : 'bg-obsidian-950 border-white/10 text-slate-300 hover:border-ambercore-500/50'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  {(selectedAnnotation.type === 'text' || selectedAnnotation.type === 'arrow') && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[10px] text-slate-400 font-medium">Color</span>
                      <div className="flex items-center gap-1.5">
                        {['#FACC15', '#FFFFFF', '#EF4444', '#38BDF8', '#10B981', '#8B6EFF', '#EC4899'].map((col) => (
                          <button
                            key={col}
                            onClick={() => updateAnnotation(selectedAnnotation.id, { color: col })}
                            style={{ backgroundColor: col }}
                            className={`w-5 h-5 rounded-full border transition ${
                              selectedAnnotation.color?.toLowerCase() === col.toLowerCase()
                                ? 'border-white ring-2 ring-ambercore-500 scale-110'
                                : 'border-white/25'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedAnnotation.type === 'blur' && (
                    <SliderRow
                      label="Blur Strength"
                      value={selectedAnnotation.blurStrength ?? 18}
                      min={4}
                      max={36}
                      suffix="px"
                      onChange={(blurStrength) => updateAnnotation(selectedAnnotation.id, { blurStrength })}
                    />
                  )}
                  <SliderRow
                    label="X Position"
                    value={selectedAnnotation.x}
                    min={0}
                    max={0.95}
                    step={0.01}
                    onChange={(x) => updateAnnotation(selectedAnnotation.id, { x })}
                  />
                  <SliderRow
                    label="Y Position"
                    value={selectedAnnotation.y}
                    min={0}
                    max={0.95}
                    step={0.01}
                    onChange={(y) => updateAnnotation(selectedAnnotation.id, { y })}
                  />
                  <SliderRow
                    label="Width"
                    value={selectedAnnotation.width}
                    min={0.04}
                    max={0.95}
                    step={0.01}
                    onChange={(width) => updateAnnotation(selectedAnnotation.id, { width })}
                  />
                  <SliderRow
                    label="Height"
                    value={selectedAnnotation.height}
                    min={0.04}
                    max={0.95}
                    step={0.01}
                    onChange={(height) => updateAnnotation(selectedAnnotation.id, { height })}
                  />
                </div>
              )}

              {/* Clickable list of all annotations in project so you can jump straight to any layer */}
              {project.annotations.length > 0 && (
                <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                  {project.annotations.map((ann) => {
                    const isSel = selected?.kind === 'annotation' && selected.id === ann.id;
                    const sec = (ann.startMs / 1000).toFixed(1);
                    return (
                      <div
                        key={ann.id}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] transition ${
                          isSel
                            ? 'bg-ambercore-500/15 border-ambercore-500/60 text-ambercore-200'
                            : 'bg-obsidian-950 border-white/[0.08] text-slate-300 hover:border-white/20'
                        }`}
                      >
                        <button
                          onClick={() => {
                            setSelected({ kind: 'annotation', id: ann.id });
                            setCurrentTimeMs(ann.startMs + 50);
                          }}
                          className="flex-1 flex items-center gap-2 text-left truncate"
                        >
                          <span className="font-mono text-[10px] text-ambercore-400 shrink-0">{sec}s</span>
                          <span className="capitalize font-semibold truncate">
                            {ann.type === 'text' ? ann.text || 'Text' : ann.type === 'blur' ? 'Blur Box' : 'Arrow'}
                          </span>
                        </button>
                        <button
                          onClick={() => deleteAnnotation(ann.id)}
                          className="text-slate-500 hover:text-red-400 shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Webcam Overlay & Dynamic Scenes */}
            <section className="space-y-3 pt-3 border-t border-white/[0.06]">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Webcam & Dynamic Scenes
                </h3>
                {project.media.webcamFile && (
                  <button
                    onClick={() =>
                      mutateProject((p) => ({
                        ...p,
                        media: { ...p.media, webcamFile: null },
                        webcam: { ...p.webcam, enabled: false },
                      }))
                    }
                    title="Detach webcam video from this project"
                    className="text-[10px] font-semibold text-slate-500 hover:text-red-400 transition"
                  >
                    Detach
                  </button>
                )}
              </div>

              {!project.media.webcamFile ? (
                <div className="p-3 rounded-xl studio-card space-y-2.5">
                  <div className="text-xs font-semibold text-slate-300">No webcam video in this project</div>
                  <p className="text-[10px] leading-relaxed text-slate-400">
                    Enable Webcam in the Recording HUD when recording, or attach any facecam video file right here to
                    unlock PiP Bubble, Split Screen, and Full Screen Cam scenes.
                  </p>
                  <button
                    onClick={async () => {
                      const picked = await window.recodme.pickWebcamVideoFile();
                      if (!picked) return;
                      mutateProject((p) => ({
                        ...p,
                        media: { ...p.media, webcamFile: picked.path },
                        webcam: { ...p.webcam, enabled: true },
                      }));
                    }}
                    className="w-full py-2 px-3 rounded-lg bg-obsidian-950 border border-white/10 hover:border-ambercore-500/60 text-xs font-bold text-ambercore-300 flex items-center justify-center gap-2 transition"
                  >
                    <Camera className="w-3.5 h-3.5" /> Attach Webcam / Facecam Video…
                  </button>
                </div>
              ) : (
                <>
                  <Toggle
                    label="Show Webcam Overlay"
                    hint={project.media.webcamFile.split(/[\\/]/).pop() || 'Webcam track linked'}
                    checked={project.webcam.enabled}
                    onChange={(enabled) => updateWebcam({ enabled })}
                  />

                  {/* Selected Webcam Scene Switch Editor */}
                  {selectedWebcamScene && (
                    <div className="p-2.5 rounded-xl studio-card border-violet-500/50 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-violet-300">Selected Scene Switch</span>
                        <button
                          onClick={() => deleteWebcamScene(selectedWebcamScene.id)}
                          className="p-1 text-red-400 hover:bg-red-500/15 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        {(
                          [
                            ['pip', 'PiP Bubble'],
                            ['fullscreen', 'Full Screen'],
                            ['split', 'Split Screen'],
                            ['hidden', 'Screen Only'],
                          ] as [WebcamLayoutMode, string][]
                        ).map(([lay, lbl]) => (
                          <button
                            key={lay}
                            onClick={() => updateWebcamScene(selectedWebcamScene.id, { layout: lay })}
                            className={`py-1 rounded text-[10px] font-bold transition ${
                              selectedWebcamScene.layout === lay
                                ? 'bg-ambercore-500 text-white'
                                : 'bg-obsidian-950 text-slate-400 hover:text-white'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <span className="text-[11px] text-slate-400 font-medium">Insert Scene Switch at Playhead</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ['pip', 'PiP Bubble'],
                          ['fullscreen', 'Full Screen Cam'],
                          ['split', 'Split Screen'],
                          ['hidden', 'Screen Only'],
                        ] as [WebcamLayoutMode, string][]
                      ).map(([layout, label]) => (
                        <button
                          key={layout}
                          onClick={() => addWebcamSceneAt(currentTimeMs, layout)}
                          className="px-2.5 py-2 rounded-lg bg-obsidian-950 border border-white/10 hover:border-violet-400/60 text-xs font-semibold text-slate-200 transition"
                        >
                          + {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {(['bottom-right', 'bottom-left', 'top-right', 'top-left'] as WebcamCorner[]).map((c) => (
                      <button
                        key={c}
                        onClick={() => updateWebcam({ corner: c })}
                        className={`py-1.5 rounded-lg text-[11px] font-semibold capitalize border ${
                          project.webcam.corner === c
                            ? 'bg-ambercore-500/15 border-ambercore-500 text-ambercore-300'
                            : 'bg-obsidian-950 border-white/10 text-slate-400'
                        }`}
                      >
                        {c.replace('-', ' ')}
                      </button>
                    ))}
                  </div>

                  <SliderRow
                    label="Bubble Size"
                    value={project.webcam.size}
                    min={0.12}
                    max={0.36}
                    step={0.01}
                    onChange={(size) => updateWebcam({ size })}
                  />
                  <SliderRow
                    label="Roundness"
                    value={project.webcam.roundness}
                    min={0}
                    max={1}
                    step={0.05}
                    onChange={(roundness) => updateWebcam({ roundness })}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400 font-medium">Border Rim</span>
                    <div className="flex items-center gap-1.5">
                      {['rgba(255, 255, 255, 0.32)', '#8B6EFF', '#38BDF8', '#10B981', '#FACC15', 'transparent'].map(
                        (col) => (
                          <button
                            key={col}
                            onClick={() => updateWebcam({ borderColor: col })}
                            style={{
                              backgroundColor: col === 'transparent' ? '#181820' : col,
                            }}
                            title={col === 'transparent' ? 'No Rim' : col}
                            className={`w-5 h-5 rounded-full border transition ${
                              project.webcam.borderColor === col
                                ? 'border-white ring-2 ring-ambercore-500 scale-110'
                                : 'border-white/25'
                            }`}
                          />
                        )
                      )}
                    </div>
                  </div>
                  <Toggle
                    label="React to Zoom (Auto-Shrink)"
                    checked={project.webcam.reactToZoom}
                    onChange={(reactToZoom) => updateWebcam({ reactToZoom })}
                  />
                  <Toggle
                    label="Mirror Camera"
                    checked={project.webcam.mirror}
                    onChange={(mirror) => updateWebcam({ mirror })}
                  />
                  <Toggle
                    label="Soft Edge Studio Vignette"
                    checked={project.webcam.backgroundBlur}
                    onChange={(backgroundBlur) => updateWebcam({ backgroundBlur })}
                  />
                </>
              )}
            </section>
          </>
        )}

        {tab === 'ai' && (
          <>
            {/* Subtitles & Lyrics (Groq Whisper API) — right at the TOP for instant zero-scroll access! */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Captions className="w-3.5 h-3.5 text-ambercore-400" />
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Subtitles & Lyrics (Groq)
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  {groqApiKey.trim() && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[9px] font-extrabold text-emerald-400">
                      KEY READY
                    </span>
                  )}
                  <button
                    onClick={handleRunWhisper}
                    title="Optional offline local whisper-cli.exe fallback"
                    className="text-[10px] font-semibold text-slate-500 hover:text-slate-300 transition"
                  >
                    Local CLI
                  </button>
                </div>
              </div>

              {/* Groq Whisper API Card */}
              <div className="p-3 rounded-xl studio-card space-y-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-slate-400 font-semibold flex items-center gap-1">
                      <KeyRound className="w-3 h-3 text-ambercore-400" /> Groq API Key
                    </span>
                    <span className="text-slate-500 font-mono">console.groq.com/keys</span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type={showGroqKey ? 'text' : 'password'}
                      value={groqApiKey}
                      onChange={(e) => setGroqApiKey(e.target.value)}
                      onBlur={() => handleSaveGroqKeyOnly(groqApiKey, groqModel)}
                      placeholder="gsk_…"
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs font-mono text-white outline-none focus:border-ambercore-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGroqKey((v) => !v)}
                      title={showGroqKey ? 'Hide API key' : 'Show API key'}
                      className="px-2 rounded-lg bg-obsidian-950 border border-white/10 text-slate-400 hover:text-white"
                    >
                      {showGroqKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400 font-medium">Whisper Model</label>
                    <select
                      value={groqModel}
                      onChange={(e) => {
                        const m = e.target.value as GroqWhisperModel;
                        setGroqModel(m);
                        handleSaveGroqKeyOnly(groqApiKey, m);
                      }}
                      className="w-full px-2 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-[11px] font-semibold text-slate-200 outline-none focus:border-ambercore-500"
                    >
                      <option value="whisper-large-v3-turbo">v3 Turbo (Fast)</option>
                      <option value="whisper-large-v3">v3 Large (Best Lyrics)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400 font-medium">Language</label>
                    <select
                      value={groqLanguage}
                      onChange={(e) => setGroqLanguage(e.target.value)}
                      className="w-full px-2 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-[11px] font-semibold text-slate-200 outline-none focus:border-ambercore-500"
                    >
                      <option value="auto">Auto-Detect</option>
                      <option value="en">English</option>
                      <option value="hi">Hindi</option>
                      <option value="ur">Urdu</option>
                      <option value="pa">Punjabi</option>
                      <option value="es">Spanish</option>
                      <option value="fr">French</option>
                      <option value="de">German</option>
                      <option value="ja">Japanese</option>
                      <option value="ko">Korean</option>
                      <option value="ar">Arabic</option>
                    </select>
                  </div>
                </div>

                {(project.media.micFile || project.audio.musicPath) && (
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400 font-medium">Transcribe Audio Track</label>
                    <select
                      value={groqAudioSource}
                      onChange={(e) => setGroqAudioSource(e.target.value as typeof groqAudioSource)}
                      className="w-full px-2 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-[11px] font-semibold text-slate-200 outline-none focus:border-ambercore-500"
                    >
                      <option value="auto">Auto (Mic or Video Audio)</option>
                      <option value="screen">Video / System Audio (Songs / Reels)</option>
                      {project.media.micFile && <option value="mic">Microphone Track</option>}
                      {project.audio.musicPath && <option value="music">Background Music File</option>}
                    </select>
                  </div>
                )}

                <input
                  type="text"
                  value={groqPrompt}
                  onChange={(e) => setGroqPrompt(e.target.value)}
                  placeholder="Optional hint (e.g. Romanized Hinglish lyrics…)"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-[11px] text-slate-200 outline-none focus:border-ambercore-500"
                />

                <button
                  disabled={groqBusy}
                  onClick={handleRunGroqWhisper}
                  className="w-full py-2 rounded-lg bg-ambercore-500 hover:bg-ambercore-400 disabled:opacity-60 text-white font-extrabold text-xs shadow-amberGlow transition flex items-center justify-center gap-2"
                >
                  {groqBusy ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Transcribing with Groq…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" /> Generate Subtitles / Lyrics
                    </>
                  )}
                </button>

                {captionStatus && (
                  <div className="text-[11px] text-ambercore-300 bg-ambercore-500/10 border border-ambercore-500/25 rounded-lg px-2.5 py-1.5 leading-snug">
                    {captionStatus}
                  </div>
                )}
              </div>

              <Toggle
                label="Show Word-Level Captions"
                checked={project.captions.enabled}
                onChange={(enabled) => updateCaptions({ enabled })}
              />

              {/* Caption / Lyrics Visual Styling */}
              {project.captions.enabled && (
                <div className="p-2.5 rounded-xl studio-card space-y-2.5">
                  <div className="grid grid-cols-4 gap-1 bg-obsidian-950 p-1 rounded-lg">
                    {(
                      [
                        ['pop', 'Lyrics'],
                        ['karaoke', 'Karaoke'],
                        ['fade', 'Fade'],
                        ['none', 'Classic'],
                      ] as [CaptionAnimation, string][]
                    ).map(([anim, lbl]) => (
                      <button
                        key={anim}
                        onClick={() => updateCaptions({ animation: anim })}
                        className={`py-1 rounded text-[10px] font-bold transition ${
                          project.captions.animation === anim
                            ? 'bg-ambercore-500 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  <SliderRow
                    label="Text Size"
                    value={project.captions.fontSize}
                    min={20}
                    max={64}
                    suffix="px"
                    onChange={(fontSize) => updateCaptions({ fontSize })}
                  />
                  <SliderRow
                    label="Bottom Position"
                    value={Math.round(project.captions.bottomOffset * 100)}
                    min={4}
                    max={34}
                    suffix="%"
                    onChange={(v) => updateCaptions({ bottomOffset: v / 100 })}
                  />

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400 font-medium">Active Word Color</span>
                    <div className="flex items-center gap-1.5">
                      {['#FACC15', '#FFFFFF', '#38BDF8', '#34D399', '#F472B6', '#A78BFA'].map((col) => (
                        <button
                          key={col}
                          onClick={() => updateCaptions({ highlightColor: col })}
                          style={{ backgroundColor: col }}
                          className={`w-5 h-5 rounded-full border transition ${
                            project.captions.highlightColor?.toLowerCase() === col.toLowerCase()
                              ? 'border-white ring-2 ring-ambercore-500 scale-110'
                              : 'border-white/25'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={manualCaptionText}
                  onChange={(e) => setManualCaptionText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddManualCue()}
                  placeholder="Add lyric / caption at playhead…"
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-obsidian-950 border border-white/10 text-xs text-white outline-none focus:border-ambercore-500"
                />
                <button
                  onClick={handleAddManualCue}
                  className="px-3 py-1.5 rounded-lg bg-ambercore-500 text-white text-xs font-bold"
                >
                  Add
                </button>
              </div>

              {project.captionCues.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-slate-400 font-semibold">
                      {project.captionCues.length} lines (click time to seek)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleExportSrt}
                        className="flex items-center gap-1 text-ambercore-400 hover:text-ambercore-300 font-bold"
                      >
                        <Download className="w-3 h-3" /> .SRT
                      </button>
                      <button
                        onClick={() => setCaptionCues([])}
                        className="text-slate-400 hover:text-red-400 font-semibold"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                    {project.captionCues.map((cue) => {
                      const sec = Math.floor(cue.startMs / 1000);
                      const stamp = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
                      return (
                        <div
                          key={cue.id}
                          className={`p-2 rounded-lg border text-xs flex items-center gap-2 ${
                            cue.deleted
                              ? 'bg-red-500/10 border-red-500/30 opacity-60 line-through'
                              : 'bg-obsidian-950 border-white/10'
                          }`}
                        >
                          <button
                            onClick={() => setCurrentTimeMs(cue.startMs)}
                            title="Jump playhead to this line"
                            className="font-mono text-[10px] font-bold text-ambercore-400 hover:underline shrink-0"
                          >
                            {stamp}
                          </button>
                          <input
                            type="text"
                            value={cue.text}
                            onChange={(e) => updateCaptionText(cue.id, e.target.value)}
                            className="flex-1 min-w-0 bg-transparent text-slate-200 outline-none"
                          />
                          <button
                            onClick={() => toggleCaptionDeleted(cue.id)}
                            title="Delete sentence to auto-trim video"
                            className="text-slate-400 hover:text-red-400 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* AI Silence Removal & Smart Pacing */}
            <section className="space-y-3 pt-3 border-t border-white/[0.06]">
              <div className="flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-ambercore-400" />
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  AI-Assisted Editing
                </h3>
              </div>

              <div className="p-3 rounded-xl studio-card space-y-3">
                <SliderRow
                  label="Silence Threshold"
                  value={silenceThreshold}
                  min={-55}
                  max={-20}
                  suffix="dB"
                  onChange={setSilenceThreshold}
                />
                <SliderRow
                  label="Min Pause Duration"
                  value={minSilenceMs}
                  min={300}
                  max={2000}
                  step={50}
                  suffix="ms"
                  onChange={setMinSilenceMs}
                />
                <button
                  onClick={handleRunSilenceRemoval}
                  className="w-full py-2 rounded-lg bg-ambercore-500 hover:bg-ambercore-400 text-white font-extrabold text-xs shadow-amberGlow transition flex items-center justify-center gap-2"
                >
                  <AudioWaveform className="w-4 h-4" /> Remove Silences Automatically
                </button>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={handleAutoZoomSuggest}
                    className="py-1.5 rounded-lg bg-obsidian-950 border border-white/10 hover:border-ambercore-500/50 text-[11px] font-semibold text-slate-200"
                  >
                    Smart Zooms
                  </button>
                  <button
                    onClick={handleSmartPacing}
                    className="py-1.5 rounded-lg bg-obsidian-950 border border-white/10 hover:border-ambercore-500/50 text-[11px] font-semibold text-slate-200"
                  >
                    Smart 2× Pacing
                  </button>
                </div>
                {aiStatus && (
                  <div className="text-[11px] text-ambercore-300 bg-ambercore-500/10 border border-ambercore-500/25 rounded-lg px-2.5 py-1.5">
                    {aiStatus}
                  </div>
                )}
              </div>
            </section>

            {/* Audio Noise Reduction & Music */}
            <section className="space-y-3 pt-3 border-t border-white/[0.06]">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Audio Polish & Tracks
              </h3>
              <Toggle
                label="AI Voice Noise Reduction"
                hint="Applies to Mic track on MP4 export (preserves music/system audio)"
                checked={project.audio.noiseReduction}
                onChange={(noiseReduction) => updateAudio({ noiseReduction })}
              />
              <Toggle
                label="Studio Voice Normalization"
                hint="Levels Mic loudness on MP4 export (speechnorm + limiter)"
                checked={project.audio.voiceNormalize}
                onChange={(voiceNormalize) => updateAudio({ voiceNormalize })}
              />

              <p className="text-[10px] text-slate-400">
                {project.media.micFile ? 'Mic track present' : 'No mic track'} · {project.media.hasSystemAudio === false ? 'No system track' : project.media.hasSystemAudio ? 'System track present' : 'System track unverified'}. Gain above 100% applies on export.
              </p>
              {/* Mic Volume + Mute */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 font-medium">Microphone Volume</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-ambercore-400 font-semibold">
                      {project.audio.micMuted ? 'Muted' : `${Math.round(project.audio.micVolume * 100)}%`}
                    </span>
                    <button
                      onClick={() => updateAudio({ micMuted: !project.audio.micMuted })}
                      title={project.audio.micMuted ? 'Unmute Mic' : 'Mute Mic'}
                      className={`p-1 rounded border transition ${
                        project.audio.micMuted
                          ? 'bg-red-500/15 border-red-500/40 text-red-400'
                          : 'bg-obsidian-950 border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      {project.audio.micMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={project.audio.micVolume}
                  onChange={(e) => updateAudio({ micVolume: Number(e.target.value), micMuted: false })}
                  className="studio-slider"
                />
              </div>

              {/* System / Video Audio Volume + Mute */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 font-medium">System / Video Audio</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-ambercore-400 font-semibold">
                      {project.audio.systemMuted ? 'Muted' : `${Math.round(project.audio.systemVolume * 100)}%`}
                    </span>
                    <button
                      onClick={() => updateAudio({ systemMuted: !project.audio.systemMuted })}
                      title={project.audio.systemMuted ? 'Unmute Video Audio' : 'Mute Video Audio'}
                      className={`p-1 rounded border transition ${
                        project.audio.systemMuted
                          ? 'bg-red-500/15 border-red-500/40 text-red-400'
                          : 'bg-obsidian-950 border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      {project.audio.systemMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={project.audio.systemVolume}
                  onChange={(e) => updateAudio({ systemVolume: Number(e.target.value), systemMuted: false })}
                  className="studio-slider"
                />
              </div>

              <div className="flex gap-1.5">
                <button
                  onClick={async () => {
                    const picked = await window.recodme.pickAudioFile();
                    if (picked) updateAudio({ musicPath: picked.path, musicName: picked.name });
                  }}
                  className="flex-1 py-2 px-3 rounded-lg bg-obsidian-950 border border-white/10 hover:border-ambercore-500/50 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2 truncate"
                >
                  <Music className="w-3.5 h-3.5 text-ambercore-400 shrink-0" />
                  <span className="truncate">
                    {project.audio.musicName ? `Music: ${project.audio.musicName}` : 'Add Background Music'}
                  </span>
                </button>
                {project.audio.musicPath && (
                  <button
                    onClick={() => updateAudio({ musicPath: null, musicName: null })}
                    title="Remove background music"
                    className="px-2.5 rounded-lg bg-obsidian-950 border border-white/10 hover:border-red-500/50 text-slate-400 hover:text-red-400 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {project.audio.musicPath && (
                <div className="p-2.5 rounded-xl studio-card space-y-2">
                  <SliderRow
                    label="Music Volume"
                    value={Math.round(project.audio.musicVolume * 100)}
                    min={0}
                    max={100}
                    suffix="%"
                    onChange={(v) => updateAudio({ musicVolume: v / 100 })}
                  />
                  <Toggle
                    label="Auto-Duck Under Voice"
                    hint="Lowers music automatically when Mic speaks (MP4 export)"
                    checked={project.audio.autoDuckMusic}
                    onChange={(autoDuckMusic) => updateAudio({ autoDuckMusic })}
                  />
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </aside>
  );
};
