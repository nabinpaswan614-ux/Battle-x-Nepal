import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  Calendar,
  Check,
  Clock,
  Copy,
  Crown,
  Gamepad2,
  Loader2,
  LogOut,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  Swords,
  Users,
  X,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Ban,
} from 'lucide-react';
import {
  Page,
  PlayerMatch,
  PlayerMatchStatus,
  PlayerMatchType,
  User,
} from '../types';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useModalBackHandler } from '../hooks/useModalBackHandler';

interface PlayerMatchesProps {
  user: User;
  onPageChange: (page: Page, id?: string) => void;
}

interface AllowedModeConfig {
  id: string;
  label: string;
  matchType: PlayerMatchType;
  maxPlayers: number;
}

const ALLOWED_MODES: AllowedModeConfig[] = [
  { id: '1v1', label: '1v1', matchType: 'Solo', maxPlayers: 2 },
  { id: '2v2', label: '2v2', matchType: 'Duo', maxPlayers: 4 },
  { id: '4v4', label: '4v4', matchType: 'Squad', maxPlayers: 8 },
  { id: 'Lone Wolf', label: 'Lone Wolf', matchType: 'Solo', maxPlayers: 2 },
];

const DEFAULT_MODE = ALLOWED_MODES[0];
const CREATOR_STATUSES: PlayerMatchStatus[] = ['Open', 'Full', 'Started', 'Completed'];

type FilterTab = 'all' | 'open' | 'created' | 'joined';

function generateMatchCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return `PM-${code}`;
}

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDefaultTimeString(): string {
  const next = new Date(Date.now() + 60 * 60 * 1000);
  const hh = String(next.getHours()).padStart(2, '0');
  const mm = String(Math.ceil(next.getMinutes() / 5) * 5 % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function getStatusBadgeClass(status: PlayerMatchStatus): string {
  switch (status) {
    case 'Open':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'Full':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'Started':
      return 'bg-purple-500/20 text-purple-300 border-purple-500/40';
    case 'Completed':
      return 'bg-blue-500/15 text-blue-300 border-blue-500/30';
    case 'Cancelled':
      return 'bg-red-500/15 text-red-300 border-red-500/30';
    default:
      return 'bg-slate-500/15 text-slate-300 border-slate-500/30';
  }
}

export default function PlayerMatches({ user, onPageChange }: PlayerMatchesProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const currentUid = auth.currentUser?.uid || user?.id || '';

  const [matches, setMatches] = useState<PlayerMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Inline feedback banner
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyMatchId, setBusyMatchId] = useState<string | null>(null);

  // Modals
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [joinTarget, setJoinTarget] = useState<PlayerMatch | null>(null);
  const [playersTarget, setPlayersTarget] = useState<PlayerMatch | null>(null);
  const [manageTarget, setManageTarget] = useState<PlayerMatch | null>(null);

  useModalBackHandler(isCreateOpen, () => setIsCreateOpen(false));
  useModalBackHandler(!!joinTarget, () => setJoinTarget(null));
  useModalBackHandler(!!playersTarget, () => setPlayersTarget(null));
  useModalBackHandler(!!manageTarget, () => setManageTarget(null));

  // Create form state
  const [title, setTitle] = useState('');
  const [gameMode, setGameMode] = useState(DEFAULT_MODE.id);
  const [entryFee, setEntryFee] = useState('0');
  const [matchDate, setMatchDate] = useState(getTodayDateString());
  const [matchTime, setMatchTime] = useState(getDefaultTimeString());
  const [roomId, setRoomId] = useState('');
  const [roomPassword, setRoomPassword] = useState('');
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  // Join modal state
  const [joinIgn, setJoinIgn] = useState(user?.ign || user?.gameIGNs?.freefire || user?.username || '');
  const [joinError, setJoinError] = useState('');

  // Manage modal state
  const [editTitle, setEditTitle] = useState('');
  const [editEntryFee, setEditEntryFee] = useState('0');
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editStatus, setEditStatus] = useState<PlayerMatchStatus>('Open');
  const [editRoomId, setEditRoomId] = useState('');
  const [editRoomPass, setEditRoomPass] = useState('');
  const [manageError, setManageError] = useState('');
  const [savingManage, setSavingManage] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  // Open create modal automatically when navigating with ?action=create
  useEffect(() => {
    if (searchParams.get('action') === 'create') {
      setIsCreateOpen(true);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('action');
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Clear feedback automatically after 4 seconds
  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(t);
  }, [feedback]);

  // Real-time Firestore listener
  useEffect(() => {
    if (!auth.currentUser) {
      setLoading(false);
      return;
    }

    const q = query(
      collection(db, 'playerMatches'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const rows = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PlayerMatch, 'id'>),
        }));
        setMatches(rows);
        setLoading(false);

        // Keep open detail modals synced with live snapshot
        setPlayersTarget((prev) => (prev ? rows.find((r) => r.id === prev.id) || null : null));
        setJoinTarget((prev) => (prev ? rows.find((r) => r.id === prev.id) || null : null));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'playerMatches');
        setFeedback({ type: 'error', message: 'Unable to load player matches right now.' });
        setLoading(false);
      }
    );

    return () => unsub();
  }, []);

  const filteredMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches.filter((m) => {
      if (activeTab === 'open' && m.status !== 'Open') return false;
      if (activeTab === 'created' && m.creatorId !== currentUid) return false;
      if (activeTab === 'joined' && !(m.playerIds || []).includes(currentUid)) return false;

      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.matchCode.toLowerCase().includes(q) ||
        m.gameMode.toLowerCase().includes(q) ||
        m.matchType.toLowerCase().includes(q) ||
        m.creatorName.toLowerCase().includes(q)
      );
    });
  }, [matches, activeTab, searchQuery, currentUid]);

  const counts = useMemo(() => ({
    all: matches.length,
    open: matches.filter((m) => m.status === 'Open').length,
    created: matches.filter((m) => m.creatorId === currentUid).length,
    joined: matches.filter((m) => (m.playerIds || []).includes(currentUid)).length,
  }), [matches, currentUid]);

  const handleCopy = (value: string, key: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const resetCreateForm = () => {
    setTitle('');
    setGameMode(DEFAULT_MODE.id);
    setEntryFee('0');
    setMatchDate(getTodayDateString());
    setMatchTime(getDefaultTimeString());
    setRoomId('');
    setRoomPassword('');
    setCreateError('');
  };

  const handleCreateMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) {
      setCreateError('Please sign in to create a match.');
      return;
    }

    const trimmedTitle = title.trim();
    const selectedMode = ALLOWED_MODES.find((m) => m.id === gameMode);
    const parsedFee = Number(entryFee);

    if (trimmedTitle.length < 3 || trimmedTitle.length > 80) {
      setCreateError('Match name must be between 3 and 80 characters.');
      return;
    }
    if (!selectedMode) {
      setCreateError('Please select a valid match mode.');
      return;
    }
    if (!Number.isFinite(parsedFee) || parsedFee < 0 || parsedFee > 100000) {
      setCreateError('Entry fee must be between Rs. 0 and Rs. 100,000.');
      return;
    }
    if (!matchDate || !matchTime) {
      setCreateError('Please select both match date and time.');
      return;
    }

    setCreating(true);
    setCreateError('');
    try {
      let uniqueId = generateMatchCode();
      for (let attempt = 0; attempt < 3; attempt++) {
        const existing = await getDoc(doc(db, 'playerMatches', uniqueId));
        if (!existing.exists()) break;
        uniqueId = generateMatchCode();
      }

      const creatorName = (user?.username || auth.currentUser.displayName || 'Player').slice(0, 100);

      await setDoc(doc(db, 'playerMatches', uniqueId), {
        id: uniqueId,
        matchCode: uniqueId,
        title: trimmedTitle,
        matchType: selectedMode.matchType,
        gameMode: selectedMode.label,
        entryFee: Math.round(parsedFee),
        maxPlayers: selectedMode.maxPlayers,
        playersCount: 0,
        matchDate,
        matchTime,
        creatorId: auth.currentUser.uid,
        creatorName,
        status: 'Open' as PlayerMatchStatus,
        playerIds: [],
        players: [],
        roomId: roomId.trim().slice(0, 60),
        roomPassword: roomPassword.trim().slice(0, 60),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setIsCreateOpen(false);
      resetCreateForm();
      setActiveTab('created');
      setFeedback({ type: 'success', message: `Match ${uniqueId} created successfully.` });
    } catch (err: any) {
      handleFirestoreError(err, OperationType.CREATE, 'playerMatches');
      setCreateError(err?.message || 'Could not create match. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  const openJoinModal = (match: PlayerMatch) => {
    setJoinIgn(user?.ign || user?.gameIGNs?.freefire || user?.username || '');
    setJoinError('');
    setJoinTarget(match);
  };

  const handleConfirmJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinTarget || !auth.currentUser) return;

    const uid = auth.currentUser.uid;
    const displayUsername = (user?.username || auth.currentUser.displayName || 'Player').slice(0, 60);
    const cleanedIgn = joinIgn.trim().slice(0, 60);

    setBusyMatchId(joinTarget.id);
    setJoinError('');

    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'playerMatches', joinTarget.id);
        const snap = await tx.get(ref);
        if (!snap.exists()) {
          throw new Error('This match no longer exists.');
        }

        const data = snap.data() as PlayerMatch;
        const currentIds = Array.isArray(data.playerIds) ? data.playerIds : [];
        const currentPlayers = Array.isArray(data.players) ? data.players : [];

        if (currentIds.includes(uid)) {
          throw new Error('You have already joined this match.');
        }
        if (data.status === 'Cancelled') {
          throw new Error('This match has been cancelled by the creator.');
        }
        if (data.status === 'Started' || data.status === 'Completed') {
          throw new Error(`Cannot join — this match is already ${data.status}.`);
        }
        if (data.status === 'Full' || currentIds.length >= data.maxPlayers) {
          throw new Error('This match is full. No slots available.');
        }

        // Find lowest open slot number from 1..maxPlayers
        const takenSlots = new Set(currentPlayers.map((p) => p.slot));
        let nextSlot = 1;
        while (takenSlots.has(nextSlot) && nextSlot <= data.maxPlayers) {
          nextSlot++;
        }

        const nextPlayerIds = [...currentIds, uid];
        const nextPlayers = [
          ...currentPlayers,
          {
            userId: uid,
            username: displayUsername,
            ign: cleanedIgn || displayUsername,
            slot: nextSlot,
          },
        ];
        const nextCount = nextPlayerIds.length;
        const nextStatus: PlayerMatchStatus = nextCount >= data.maxPlayers ? 'Full' : 'Open';

        tx.update(ref, {
          playerIds: nextPlayerIds,
          players: nextPlayers,
          playersCount: nextCount,
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      });

      const joinedCode = joinTarget.matchCode;
      setJoinTarget(null);
      setFeedback({ type: 'success', message: `Successfully joined match ${joinedCode}.` });
    } catch (err: any) {
      handleFirestoreError(err, OperationType.UPDATE, `playerMatches/${joinTarget.id}`);
      setJoinError(err?.message || 'Unable to join match. Please try again.');
    } finally {
      setBusyMatchId(null);
    }
  };

  const handleLeaveMatch = async (match: PlayerMatch) => {
    if (!auth.currentUser) return;
    const uid = auth.currentUser.uid;
    setBusyMatchId(match.id);

    try {
      await runTransaction(db, async (tx) => {
        const ref = doc(db, 'playerMatches', match.id);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error('Match not found.');

        const data = snap.data() as PlayerMatch;
        const currentIds = Array.isArray(data.playerIds) ? data.playerIds : [];
        const currentPlayers = Array.isArray(data.players) ? data.players : [];

        if (!currentIds.includes(uid)) {
          throw new Error('You are not in this match.');
        }
        if (data.status !== 'Open' && data.status !== 'Full') {
          throw new Error(`Cannot leave after match is ${data.status}.`);
        }

        const nextPlayerIds = currentIds.filter((id) => id !== uid);
        const nextPlayers = currentPlayers.filter((p) => p.userId !== uid);

        tx.update(ref, {
          playerIds: nextPlayerIds,
          players: nextPlayers,
          playersCount: nextPlayerIds.length,
          status: 'Open' as PlayerMatchStatus,
          updatedAt: serverTimestamp(),
        });
      });

      setFeedback({ type: 'success', message: `You left match ${match.matchCode}.` });
    } catch (err: any) {
      handleFirestoreError(err, OperationType.UPDATE, `playerMatches/${match.id}`);
      setFeedback({ type: 'error', message: err?.message || 'Could not leave match.' });
    } finally {
      setBusyMatchId(null);
    }
  };

  const openManageModal = (match: PlayerMatch) => {
    setEditTitle(match.title);
    setEditEntryFee(String(match.entryFee));
    setEditDate(match.matchDate);
    setEditTime(match.matchTime);
    setEditStatus(match.status);
    setEditRoomId(match.roomId || '');
    setEditRoomPass(match.roomPassword || '');
    setManageError('');
    setConfirmCancel(false);
    setManageTarget(match);
  };

  const handleSaveManage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manageTarget || !auth.currentUser) return;

    const trimmedTitle = editTitle.trim();
    const parsedFee = Number(editEntryFee);

    if (trimmedTitle.length < 3 || trimmedTitle.length > 80) {
      setManageError('Match name must be between 3 and 80 characters.');
      return;
    }
    if (!Number.isFinite(parsedFee) || parsedFee < 0 || parsedFee > 100000) {
      setManageError('Entry fee must be between Rs. 0 and Rs. 100,000.');
      return;
    }
    if (!editDate || !editTime) {
      setManageError('Please set both date and time.');
      return;
    }

    setSavingManage(true);
    setManageError('');
    try {
      await updateDoc(doc(db, 'playerMatches', manageTarget.id), {
        title: trimmedTitle,
        entryFee: Math.round(parsedFee),
        matchDate: editDate,
        matchTime: editTime,
        status: editStatus,
        roomId: editRoomId.trim().slice(0, 60),
        roomPassword: editRoomPass.trim().slice(0, 60),
        updatedAt: serverTimestamp(),
      });
      setManageTarget(null);
      setFeedback({ type: 'success', message: `Match ${manageTarget.matchCode} updated.` });
    } catch (err: any) {
      handleFirestoreError(err, OperationType.UPDATE, `playerMatches/${manageTarget.id}`);
      setManageError(err?.message || 'Failed to save changes.');
    } finally {
      setSavingManage(false);
    }
  };

  const handleCancelMatch = async () => {
    if (!manageTarget || !auth.currentUser) return;
    setSavingManage(true);
    setManageError('');
    try {
      await updateDoc(doc(db, 'playerMatches', manageTarget.id), {
        status: 'Cancelled' as PlayerMatchStatus,
        updatedAt: serverTimestamp(),
      });
      const code = manageTarget.matchCode;
      setManageTarget(null);
      setConfirmCancel(false);
      setFeedback({ type: 'success', message: `Match ${code} has been cancelled.` });
    } catch (err: any) {
      handleFirestoreError(err, OperationType.UPDATE, `playerMatches/${manageTarget.id}`);
      setManageError(err?.message || 'Failed to cancel match.');
    } finally {
      setSavingManage(false);
    }
  };

  return (
    <div className="pb-28 max-w-lg mx-auto bg-[#07152b] min-h-screen text-white">
      {/* Header */}
      <div className="sticky top-0 z-30 bg-[#07152b]/95 backdrop-blur-md border-b border-purple-500/20 px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onPageChange(Page.HOME)}
              className="w-9 h-9 rounded-xl bg-[#0f1d3b] border border-[#223963] flex items-center justify-center text-slate-300 hover:text-white active:scale-95 transition-all shrink-0"
              aria-label="Back to home"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="min-w-0">
              <h1 className="text-base font-black tracking-tight text-white flex items-center gap-1.5 truncate">
                <Swords size={16} className="text-purple-400 shrink-0" />
                Player Matches
              </h1>
              <p className="text-[10px] font-bold uppercase tracking-widest text-purple-300/80">
                Create &amp; Join Custom Rooms
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              resetCreateForm();
              setIsCreateOpen(true);
            }}
            className="px-3.5 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-lg shadow-purple-600/30 active:scale-95 transition-all shrink-0"
          >
            <Plus size={15} className="stroke-[2.8]" />
            Create Match
          </button>
        </div>
      </div>

      {/* Inline Feedback Banner */}
      <AnimatePresence>
        {feedback && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="px-4 pt-3"
          >
            <div
              className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-red-500/15 border-red-500/30 text-red-300'
              }`}
            >
              {feedback.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
              <span className="flex-1">{feedback.message}</span>
              <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
                <X size={14} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Search & Filter Tabs */}
      <div className="px-4 pt-4 space-y-3">
        <div className="relative">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by match name, mode or ID (PM-...)..."
            className="w-full h-10 pl-10 pr-4 bg-[#0d1c36] border border-[#1e3461] focus:border-purple-500 rounded-xl text-xs font-semibold text-white placeholder:text-slate-500 outline-none transition-colors"
          />
        </div>

        <div className="grid grid-cols-4 gap-1.5 bg-[#0d1c36] p-1 rounded-xl border border-[#1e3461]">
          {(
            [
              { id: 'all', label: 'All', count: counts.all },
              { id: 'open', label: 'Open', count: counts.open },
              { id: 'created', label: 'Created', count: counts.created },
              { id: 'joined', label: 'Joined', count: counts.joined },
            ] as { id: FilterTab; label: string; count: number }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`py-2 px-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all flex flex-col items-center leading-tight ${
                activeTab === tab.id
                  ? 'bg-purple-600 text-white shadow-md shadow-purple-600/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              <span className={`text-[9px] mt-0.5 ${activeTab === tab.id ? 'text-purple-100' : 'text-slate-500'}`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Match List */}
      <div className="px-4 pt-4 space-y-3.5">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center">
            <Loader2 size={28} className="text-purple-400 animate-spin mb-3" />
            <p className="text-[11px] font-black uppercase tracking-widest text-slate-400">
              Loading player matches...
            </p>
          </div>
        ) : filteredMatches.length === 0 ? (
          <div className="bg-[#0d1c36] border border-[#1e3461] rounded-3xl p-8 text-center">
            <div className="w-12 h-12 rounded-2xl bg-purple-600/15 border border-purple-500/30 flex items-center justify-center text-purple-400 mx-auto mb-3">
              <Swords size={22} />
            </div>
            <h3 className="text-sm font-black text-white">No matches found</h3>
            <p className="text-xs text-slate-400 mt-1">
              {activeTab === 'created'
                ? 'You have not created any matches yet.'
                : activeTab === 'joined'
                ? 'You have not joined any player matches yet.'
                : 'Be the first to host a custom match for players to join.'}
            </p>
            <button
              type="button"
              onClick={() => {
                resetCreateForm();
                setIsCreateOpen(true);
              }}
              className="mt-4 px-5 py-2.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-black uppercase tracking-wider inline-flex items-center gap-1.5 shadow-lg shadow-purple-600/30 active:scale-95 transition-all"
            >
              <Plus size={15} />
              Create Match
            </button>
          </div>
        ) : (
          filteredMatches.map((match) => {
            const isCreator = match.creatorId === currentUid;
            const isJoined = (match.playerIds || []).includes(currentUid);
            const availableSlots = Math.max(0, match.maxPlayers - (match.playersCount || 0));
            const fillPct = match.maxPlayers > 0
              ? Math.min(100, Math.round(((match.playersCount || 0) / match.maxPlayers) * 100))
              : 0;
            const isFull = availableSlots === 0 || match.status === 'Full';
            const canJoin = !isJoined && match.status === 'Open' && !isFull;
            const canLeave = isJoined && (match.status === 'Open' || match.status === 'Full');
            const isBusy = busyMatchId === match.id;
            const isLocked = match.status === 'Completed' || match.status === 'Cancelled';

            return (
              <motion.div
                key={match.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-[#0d1c36] border border-[#1e3461] rounded-3xl p-4 shadow-lg"
              >
                {/* Top Row: Match ID + Status */}
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <button
                    type="button"
                    onClick={() => handleCopy(match.matchCode, match.id)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#07152b] border border-[#223963] text-[10px] font-black tracking-wider text-purple-300 hover:border-purple-500/50 transition-colors"
                    title="Copy Match ID"
                  >
                    <span>{match.matchCode}</span>
                    {copiedKey === match.id ? (
                      <Check size={11} className="text-emerald-400" />
                    ) : (
                      <Copy size={11} className="text-slate-400" />
                    )}
                  </button>

                  <div className="flex items-center gap-1.5">
                    {isCreator && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-purple-600/20 border border-purple-500/40 text-[9px] font-black uppercase tracking-wider text-purple-300">
                        <Crown size={10} />
                        Host
                      </span>
                    )}
                    <span
                      className={`px-2.5 py-0.5 rounded-lg border text-[10px] font-black uppercase tracking-wider ${getStatusBadgeClass(
                        match.status
                      )}`}
                    >
                      {match.status}
                    </span>
                  </div>
                </div>

                {/* Title & Host */}
                <h3 className="text-sm font-black text-white leading-snug">{match.title}</h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Hosted by <span className="text-slate-200 font-bold">{match.creatorName}</span>
                </p>

                {/* Info Grid */}
                <div className="grid grid-cols-3 gap-2 mt-3">
                  <div className="bg-[#07152b] border border-[#1a2f56] rounded-xl p-2 text-center">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Type</p>
                    <p className="text-xs font-black text-white mt-0.5">{match.matchType}</p>
                  </div>
                  <div className="bg-[#07152b] border border-[#1a2f56] rounded-xl p-2 text-center">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Mode</p>
                    <p className="text-[11px] font-black text-purple-300 mt-0.5 truncate">{match.gameMode}</p>
                  </div>
                  <div className="bg-[#07152b] border border-[#1a2f56] rounded-xl p-2 text-center">
                    <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Entry Fee</p>
                    <p className="text-xs font-black text-emerald-400 mt-0.5">
                      {match.entryFee > 0 ? `Rs. ${match.entryFee}` : 'FREE'}
                    </p>
                  </div>
                </div>

                {/* Schedule */}
                <div className="flex items-center gap-4 mt-3 text-[11px] font-semibold text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar size={12} className="text-purple-400" />
                    {match.matchDate}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock size={12} className="text-purple-400" />
                    {match.matchTime}
                  </span>
                </div>

                {/* Slots Progress */}
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[10px] font-bold mb-1">
                    <span className="text-slate-300 flex items-center gap-1">
                      <Users size={11} className="text-purple-400" />
                      {match.playersCount} / {match.maxPlayers} Joined
                    </span>
                    <span className={availableSlots > 0 ? 'text-emerald-400' : 'text-amber-400'}>
                      {availableSlots > 0 ? `${availableSlots} slots left` : 'No slots left'}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-[#07152b] rounded-full overflow-hidden border border-[#1a2f56]">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        fillPct >= 100 ? 'bg-amber-500' : 'bg-purple-500'
                      }`}
                      style={{ width: `${fillPct}%` }}
                    />
                  </div>
                </div>

                {/* Room Credentials Preview for Creator or Joined Players */}
                {(isCreator || isJoined) && (match.roomId || match.roomPassword) && (
                  <div className="mt-3 p-2.5 rounded-xl bg-purple-600/10 border border-purple-500/30 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <KeyRound size={13} className="text-purple-400 shrink-0" />
                      <span className="text-slate-300 truncate">
                        Room: <strong className="text-white">{match.roomId || 'TBA'}</strong>
                        {match.roomPassword ? (
                          <>
                            {' '}| Pass: <strong className="text-white">{match.roomPassword}</strong>
                          </>
                        ) : null}
                      </span>
                    </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex items-center gap-2 mt-3.5">
                  <button
                    type="button"
                    onClick={() => setPlayersTarget(match)}
                    className="flex-1 h-10 bg-[#07152b] hover:bg-[#102446] border border-[#223963] text-slate-200 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Users size={13} />
                    Players ({match.playersCount})
                  </button>

                  {isCreator && !isLocked && (
                    <button
                      type="button"
                      onClick={() => openManageModal(match)}
                      className="flex-1 h-10 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-md shadow-purple-600/30 active:scale-95 transition-all"
                    >
                      <Settings2 size={13} />
                      Manage
                    </button>
                  )}

                  {!isJoined && (
                    <button
                      type="button"
                      disabled={!canJoin || isBusy}
                      onClick={() => openJoinModal(match)}
                      className={`flex-1 h-10 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                        canJoin
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-600/25 active:scale-95'
                          : 'bg-[#13223e] text-slate-500 cursor-not-allowed border border-[#1f3359]'
                      }`}
                    >
                      {isBusy ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : canJoin ? (
                        'Join Match'
                      ) : match.status === 'Cancelled' ? (
                        'Cancelled'
                      ) : match.status === 'Completed' ? (
                        'Completed'
                      ) : match.status === 'Started' ? (
                        'Started'
                      ) : (
                        'Match Full'
                      )}
                    </button>
                  )}

                  {canLeave && !isCreator && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleLeaveMatch(match)}
                      className="flex-1 h-10 bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      {isBusy ? <Loader2 size={14} className="animate-spin" /> : <LogOut size={13} />}
                      Leave
                    </button>
                  )}

                  {isJoined && !canLeave && (
                    <span className="flex-1 h-10 rounded-xl bg-purple-600/15 border border-purple-500/30 text-purple-300 text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1">
                      <Check size={13} />
                      Joined
                    </span>
                  )}
                </div>
              </motion.div>
            );
          })
        )}
      </div>

      {/* Create Match Modal */}
      <AnimatePresence>
        {isCreateOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => !creating && setIsCreateOpen(false)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              className="w-full max-w-lg bg-[#0a162c] border border-purple-500/30 rounded-t-[2rem] sm:rounded-[2rem] p-5 max-h-[92vh] overflow-y-auto shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-purple-600/20 border border-purple-500/40 flex items-center justify-center text-purple-400">
                    <Swords size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-black uppercase tracking-tight text-white">Create New Match</h2>
                    <p className="text-[10px] font-bold text-slate-400">
                      Unique Match ID will be generated automatically
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => !creating && setIsCreateOpen(false)}
                  className="p-2 rounded-xl bg-white/5 text-slate-400 hover:text-white"
                >
                  <X size={18} />
                </button>
              </div>

              {createError && (
                <div className="mb-4 p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-bold flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{createError}</span>
                </div>
              )}

              <form onSubmit={handleCreateMatch} className="space-y-4">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                    Match Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Night Custom Scrims"
                    className="w-full h-11 px-3.5 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                    Match Mode
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {ALLOWED_MODES.map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setGameMode(mode.id)}
                        className={`py-3 px-3 rounded-xl border text-left transition-all flex items-center justify-between ${
                          gameMode === mode.id
                            ? 'bg-purple-600 border-purple-500 text-white shadow-md shadow-purple-600/30'
                            : 'bg-[#07152b] border-[#223963] text-slate-300 hover:border-purple-500/40'
                        }`}
                      >
                        <span className="text-xs font-black uppercase tracking-wider">{mode.label}</span>
                        <span
                          className={`text-[10px] font-bold ${
                            gameMode === mode.id ? 'text-purple-100' : 'text-slate-500'
                          }`}
                        >
                          {mode.maxPlayers} Players
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                    Entry Fee (Rs.)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    step={1}
                    required
                    value={entryFee}
                    onChange={(e) => setEntryFee(e.target.value)}
                    className="w-full h-11 px-3.5 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Match Date
                    </label>
                    <input
                      type="date"
                      required
                      value={matchDate}
                      onChange={(e) => setMatchDate(e.target.value)}
                      className="w-full h-11 px-3 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Match Time
                    </label>
                    <input
                      type="time"
                      required
                      value={matchTime}
                      onChange={(e) => setMatchTime(e.target.value)}
                      className="w-full h-11 px-3 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Room ID (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={roomId}
                      onChange={(e) => setRoomId(e.target.value)}
                      placeholder="Share later if needed"
                      className="w-full h-10 px-3 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Room Pass (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={roomPassword}
                      onChange={(e) => setRoomPassword(e.target.value)}
                      placeholder="Share later if needed"
                      className="w-full h-10 px-3 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                </div>

                <p className="text-[10px] text-slate-400 bg-[#07152b] border border-[#1a2f56] rounded-xl p-2.5 leading-relaxed">
                  Custom matches do not automatically charge or modify wallet balances. Set the entry fee as information for joining players.
                </p>

                <button
                  type="submit"
                  disabled={creating}
                  className="w-full h-12 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-black uppercase tracking-widest shadow-lg shadow-purple-600/30 flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.98] transition-all"
                >
                  {creating ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
                  {creating ? 'Creating Match...' : 'Create Match'}
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Join Match Modal */}
      <AnimatePresence>
        {joinTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => !busyMatchId && setJoinTarget(null)}
          >
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              className="w-full max-w-sm bg-[#0a162c] border border-purple-500/30 rounded-3xl p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-black uppercase text-white">Join Match</h3>
                  <p className="text-[10px] font-bold text-purple-300">{joinTarget.matchCode}</p>
                </div>
                <button
                  type="button"
                  onClick={() => !busyMatchId && setJoinTarget(null)}
                  className="p-2 rounded-xl bg-white/5 text-slate-400 hover:text-white"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-3 rounded-xl bg-[#07152b] border border-[#1a2f56] mb-4 space-y-1 text-xs">
                <p className="font-black text-white">{joinTarget.title}</p>
                <p className="text-slate-400">
                  {joinTarget.matchType} • {joinTarget.gameMode} •{' '}
                  <span className="text-emerald-400 font-bold">
                    {joinTarget.entryFee > 0 ? `Rs. ${joinTarget.entryFee}` : 'FREE'}
                  </span>
                </p>
                <p className="text-slate-400">
                  Slots left:{' '}
                  <strong className="text-white">
                    {Math.max(0, joinTarget.maxPlayers - joinTarget.playersCount)}
                  </strong>{' '}
                  / {joinTarget.maxPlayers}
                </p>
              </div>

              {joinError && (
                <div className="mb-3 p-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-bold flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{joinError}</span>
                </div>
              )}

              <form onSubmit={handleConfirmJoin} className="space-y-3">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                    In-Game Name (IGN)
                  </label>
                  <div className="relative">
                    <Gamepad2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      maxLength={60}
                      required
                      value={joinIgn}
                      onChange={(e) => setJoinIgn(e.target.value)}
                      placeholder="Enter your in-game name"
                      className="w-full h-11 pl-9 pr-3 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busyMatchId === joinTarget.id}
                  className="w-full h-11 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {busyMatchId === joinTarget.id ? <Loader2 size={15} className="animate-spin" /> : null}
                  Confirm Join
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Joined Players Modal */}
      <AnimatePresence>
        {playersTarget && (() => {
          const isCreator = playersTarget.creatorId === currentUid;
          const isJoined = (playersTarget.playerIds || []).includes(currentUid);
          const sortedPlayers = [...(playersTarget.players || [])].sort((a, b) => a.slot - b.slot);

          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setPlayersTarget(null)}
            >
              <motion.div
                initial={{ scale: 0.94, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.94, opacity: 0 }}
                className="w-full max-w-sm bg-[#0a162c] border border-purple-500/30 rounded-3xl p-5 max-h-[85vh] flex flex-col shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h3 className="text-sm font-black uppercase text-white">Joined Players</h3>
                    <p className="text-[10px] font-bold text-slate-400">
                      {playersTarget.matchCode} • {playersTarget.playersCount}/{playersTarget.maxPlayers} Filled
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPlayersTarget(null)}
                    className="p-2 rounded-xl bg-white/5 text-slate-400 hover:text-white"
                  >
                    <X size={16} />
                  </button>
                </div>

                {(isCreator || isJoined) && (playersTarget.roomId || playersTarget.roomPassword) && (
                  <div className="mb-3 p-3 rounded-xl bg-purple-600/15 border border-purple-500/30 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Room ID:</span>
                      <span className="font-black text-white flex items-center gap-1.5">
                        {playersTarget.roomId || 'TBA'}
                        {playersTarget.roomId && (
                          <button type="button" onClick={() => handleCopy(playersTarget.roomId || '', 'rid')}>
                            {copiedKey === 'rid' ? (
                              <Check size={12} className="text-emerald-400" />
                            ) : (
                              <Copy size={12} className="text-purple-300" />
                            )}
                          </button>
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Password:</span>
                      <span className="font-black text-white flex items-center gap-1.5">
                        {playersTarget.roomPassword || 'TBA'}
                        {playersTarget.roomPassword && (
                          <button type="button" onClick={() => handleCopy(playersTarget.roomPassword || '', 'rpass')}>
                            {copiedKey === 'rpass' ? (
                              <Check size={12} className="text-emerald-400" />
                            ) : (
                              <Copy size={12} className="text-purple-300" />
                            )}
                          </button>
                        )}
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
                  {sortedPlayers.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      No players have joined yet. {playersTarget.maxPlayers} slots available.
                    </div>
                  ) : (
                    sortedPlayers.map((p) => (
                      <div
                        key={p.userId}
                        className="flex items-center justify-between p-2.5 rounded-xl bg-[#07152b] border border-[#1a2f56]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-purple-600/20 border border-purple-500/30 text-purple-300 text-[10px] font-black flex items-center justify-center shrink-0">
                            #{p.slot}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">
                              {p.ign || p.username}
                              {p.userId === currentUid ? (
                                <span className="ml-1.5 text-[9px] text-purple-400 uppercase">(You)</span>
                              ) : null}
                            </p>
                            {p.ign && p.ign !== p.username && (
                              <p className="text-[10px] text-slate-400 truncate">{p.username}</p>
                            )}
                          </div>
                        </div>
                        <span className="text-[9px] font-black uppercase text-emerald-400">Slot {p.slot}</span>
                      </div>
                    ))
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setPlayersTarget(null)}
                  className="mt-4 w-full h-10 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-black uppercase tracking-wider"
                >
                  Close
                </button>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Creator Manage Modal */}
      <AnimatePresence>
        {manageTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => !savingManage && setManageTarget(null)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              className="w-full max-w-lg bg-[#0a162c] border border-purple-500/30 rounded-t-[2rem] sm:rounded-[2rem] p-5 max-h-[92vh] overflow-y-auto shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-black uppercase text-white">Manage Match</h2>
                  <p className="text-[10px] font-bold text-purple-300">
                    {manageTarget.matchCode} • {manageTarget.playersCount}/{manageTarget.maxPlayers} Joined
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !savingManage && setManageTarget(null)}
                  className="p-2 rounded-xl bg-white/5 text-slate-400 hover:text-white"
                >
                  <X size={18} />
                </button>
              </div>

              {manageError && (
                <div className="mb-4 p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 text-xs font-bold flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{manageError}</span>
                </div>
              )}

              <form onSubmit={handleSaveManage} className="space-y-4">
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                    Match Status
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {CREATOR_STATUSES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setEditStatus(st)}
                        className={`py-2 rounded-xl border text-[10px] font-black uppercase tracking-wider transition-all ${
                          editStatus === st
                            ? 'bg-purple-600 border-purple-500 text-white shadow-md shadow-purple-600/30'
                            : 'bg-[#07152b] border-[#223963] text-slate-400 hover:text-white'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                    Match Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full h-10 px-3 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Match Mode
                    </label>
                    <div className="h-10 px-3 bg-[#07152b]/70 border border-[#1a2f56] rounded-xl text-xs font-black text-purple-300 flex items-center justify-between">
                      <span>{manageTarget.gameMode}</span>
                      <span className="text-[10px] font-bold text-slate-400">
                        {manageTarget.maxPlayers} Players
                      </span>
                    </div>
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Entry Fee (Rs.)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      required
                      value={editEntryFee}
                      onChange={(e) => setEditEntryFee(e.target.value)}
                      className="w-full h-10 px-3 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Date
                    </label>
                    <input
                      type="date"
                      required
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="w-full h-10 px-2.5 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Time
                    </label>
                    <input
                      type="time"
                      required
                      value={editTime}
                      onChange={(e) => setEditTime(e.target.value)}
                      className="w-full h-10 px-2.5 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Room ID
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={editRoomId}
                      onChange={(e) => setEditRoomId(e.target.value)}
                      placeholder="Custom room ID"
                      className="w-full h-10 px-3 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                      Room Password
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={editRoomPass}
                      onChange={(e) => setEditRoomPass(e.target.value)}
                      placeholder="Custom room pass"
                      className="w-full h-10 px-3 bg-[#07152b] border border-[#223963] focus:border-purple-500 rounded-xl text-xs font-semibold text-white outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingManage}
                  className="w-full h-11 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 shadow-lg shadow-purple-600/30 disabled:opacity-50"
                >
                  {savingManage ? <Loader2 size={15} className="animate-spin" /> : null}
                  Save Changes
                </button>
              </form>

              {/* Cancel Match Section with Inline Confirmation */}
              <div className="mt-4 pt-4 border-t border-[#1e3461]">
                {!confirmCancel ? (
                  <button
                    type="button"
                    disabled={savingManage}
                    onClick={() => setConfirmCancel(true)}
                    className="w-full h-10 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Ban size={14} />
                    Cancel Match
                  </button>
                ) : (
                  <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 space-y-2.5">
                    <p className="text-xs font-bold text-red-200 flex items-center gap-2">
                      <ShieldAlert size={15} className="shrink-0" />
                      Cancel {manageTarget.matchCode}? Players will no longer be able to join.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={savingManage}
                        onClick={() => setConfirmCancel(false)}
                        className="h-9 bg-[#07152b] border border-[#223963] text-slate-300 rounded-lg text-[11px] font-black uppercase"
                      >
                        Keep Open
                      </button>
                      <button
                        type="button"
                        disabled={savingManage}
                        onClick={handleCancelMatch}
                        className="h-9 bg-red-600 hover:bg-red-500 text-white rounded-lg text-[11px] font-black uppercase flex items-center justify-center gap-1"
                      >
                        {savingManage ? <Loader2 size={13} className="animate-spin" /> : null}
                        Confirm Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
