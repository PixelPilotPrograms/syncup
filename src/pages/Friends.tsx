import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Clock3,
  DoorOpen,
  Headphones,
  Lock,
  RefreshCw,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { FriendInfo, FriendRequest, UserPublic } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, timeAgo } from '../lib/format';
import { useSocket } from '../state/socket';
import { useToast } from '../state/toast';
import { Avatar, ConfirmDialog, EmptyState, PageHeader, Spinner } from '../components/ui';

type Suggestion = UserPublic & { online: boolean };
type FriendsData = { friends: FriendInfo[]; incoming: FriendRequest[]; outgoing: FriendRequest[]; suggestions: Suggestion[] };

export default function FriendsPage() {
  const socket = useSocket();
  const { toast } = useToast();
  const [data, setData] = useState<FriendsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState('');
  const [respondingId, setRespondingId] = useState<number | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<FriendInfo | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setError('');
    try {
      const res = await api<FriendsData>('/api/friends');
      setData(res);
    } catch (err) {
      if (!quiet) setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const offFriend = socket.on('friend:update', () => void load(true));
    const offPresence = socket.on('presence:update', () => void load(true));
    const timer = window.setInterval(() => void load(true), 25_000);
    return () => {
      offFriend();
      offPresence();
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const sendRequest = async (name: string) => {
    const target = name.trim();
    if (!target) {
      setFormError('Enter a username to add.');
      return;
    }
    setFormError('');
    try {
      const res = await api<{ message?: string; autoAccepted?: boolean }>('/api/friends/request', { method: 'POST', body: { username: target } });
      toast(res.message || `Friend request sent to ${target}.`, 'success');
      return true;
    } catch (err) {
      const msg = errorMessage(err);
      setFormError(msg);
      return false;
    }
  };

  const submitUsername = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    const ok = await sendRequest(username);
    if (ok) {
      setUsername('');
      await load(true);
    }
    setSending(false);
  };

  const addSuggestion = async (person: Suggestion) => {
    if (addingId !== null) return;
    setAddingId(person.id);
    const ok = await sendRequest(person.username);
    if (ok) await load(true);
    setAddingId(null);
  };

  const respond = async (request: FriendRequest, accept: boolean) => {
    if (respondingId !== null) return;
    setRespondingId(request.id);
    try {
      await api('/api/friends/respond', { method: 'POST', body: { requestId: request.id, accept } });
      toast(accept ? `You and ${request.from.username} are now friends.` : `Declined ${request.from.username}’s request.`, accept ? 'success' : 'info');
      await load(true);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setRespondingId(null);
    }
  };

  const confirmRemove = async () => {
    if (!removeTarget || removing) return;
    setRemoving(true);
    try {
      await api(`/api/friends/${removeTarget.id}`, { method: 'DELETE' });
      toast(`Removed ${removeTarget.username} from your friends.`, 'success');
      setRemoveTarget(null);
      await load(true);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setRemoving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[55vh] items-center justify-center">
        <Spinner size={26} className="text-violet-400" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <EmptyState
        icon={Users}
        title="Could not load your friends"
        description={error}
        action={
          <button type="button" className="btn btn-primary" onClick={() => { setLoading(true); void load(); }}>
            Try again
          </button>
        }
      />
    );
  }

  if (!data) return null;
  const friends = data.friends;
  const onlineCount = friends.filter((f) => f.online).length;
  const listeningNow = friends.filter((f) => f.listeningRoomCode);

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Your crew"
        title="Friends"
        subtitle="Friends are local profiles on this SyncUp host. See who is online, who is listening, and hop into public rooms together."
        actions={
          <button type="button" className="btn btn-secondary" onClick={() => void load()}>
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

      {/* Add friend */}
      <section className="card p-5 sm:p-6">
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center">
          <div>
            <h2 className="font-display text-base font-semibold">Add a friend by username</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--text-2)]">Ask for their exact SyncUp username on this host. If they already sent you a request, adding them back connects you instantly.</p>
          </div>
          <form onSubmit={submitUsername} className="flex flex-col gap-2 sm:flex-row">
            <input className="input min-w-0 flex-1" value={username} onChange={(e) => { setUsername(e.target.value); setFormError(''); }} placeholder="Exact username, e.g. Nova" maxLength={24} aria-label="Username" autoComplete="off" />
            <button type="submit" className="btn btn-primary shrink-0" disabled={sending || !username.trim()}>
              {sending ? <Spinner size={15} /> : <UserPlus size={15} />} Send request
            </button>
          </form>
        </div>
        {formError && <p className="mt-3 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">{formError}</p>}
      </section>

      {/* Incoming requests */}
      {data.incoming.length > 0 && (
        <section className="card border-amber-400/25 p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2">
            <h2 className="font-display text-base font-semibold">Friend requests</h2>
            <span className="chip !border-amber-400/30 !bg-amber-500/10 !text-amber-200">{data.incoming.length}</span>
          </div>
          <div className="space-y-2.5">
            {data.incoming.map((request) => (
              <div key={request.id} className="flex flex-wrap items-center gap-3 rounded-2xl border p-3" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <Avatar user={request.from} size="lg" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{request.from.username}</p>
                  <p className="mt-0.5 text-xs text-[var(--text-2)]">Wants to be friends · {timeAgo(request.createdAt)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button type="button" className="btn btn-primary btn-sm" disabled={respondingId !== null} onClick={() => void respond(request, true)}>
                    {respondingId === request.id ? <Spinner size={13} /> : <Check size={14} />} Accept
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={respondingId !== null} onClick={() => void respond(request, false)}>
                    <X size={14} /> Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          {/* Friends list */}
          <section>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold">Your friends</h2>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">
                  {friends.length} {friends.length === 1 ? 'friend' : 'friends'} · {onlineCount} online · {listeningNow.length} listening now
                </p>
              </div>
            </div>

            {friends.length === 0 ? (
              <EmptyState
                icon={Users}
                title="No friends yet"
                description="Add someone by username above, or send a request to a local profile from the suggestions. When a friend hosts a public room, a Join button appears right here."
              />
            ) : (
              <div className="card divide-y overflow-hidden" style={{ borderColor: 'var(--line)' }}>
                {friends.map((friend) => (
                  <div key={friend.id} className="flex flex-wrap items-center gap-3 p-4 transition hover:bg-[var(--card-2)] sm:flex-nowrap" style={{ borderColor: 'var(--line)' }}>
                    <Avatar user={friend} size="lg" online={friend.online} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 truncate text-sm font-semibold">
                        <span className="truncate">{friend.username}</span>
                        {friend.listeningRoomCode && (
                          <span className="chip chip-accent !px-2 !py-0.5 text-[9px]">
                            <Headphones size={10} /> Listening
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-[var(--text-2)]">
                        {friend.listeningRoomCode ? (
                          <>
                            <Headphones size={12} className="shrink-0 text-violet-300" />
                            <span className="truncate">In “{friend.listeningRoomName || 'a room'}”</span>
                          </>
                        ) : friend.online ? (
                          <>
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Online on this host
                          </>
                        ) : (
                          'Offline'
                        )}
                      </p>
                      {friend.bio && <p className="mt-1 line-clamp-1 text-[11px] text-[var(--text-3)]">{friend.bio}</p>}
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-1.5">
                      {friend.listeningRoomCode &&
                        (friend.canJoinRoom ? (
                          <Link to={`/join?code=${encodeURIComponent(friend.listeningRoomCode)}`} className="btn btn-primary btn-sm">
                            <DoorOpen size={14} /> Join room
                          </Link>
                        ) : (
                          <span className="chip" title="This room is private, password protected, full, or still scheduled. Ask your friend for an invite.">
                            <Lock size={11} /> Invite only
                          </span>
                        ))}
                      <button type="button" className="icon-btn h-9 w-9 hover:!border-rose-400/40 hover:!text-rose-300" onClick={() => setRemoveTarget(friend)} title={`Remove ${friend.username}`} aria-label={`Remove ${friend.username}`}>
                        <UserMinus size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Suggestions */}
          <section>
            <div className="mb-4">
              <h2 className="font-display text-lg font-semibold">People on this host</h2>
              <p className="mt-0.5 text-xs text-[var(--text-2)]">Local profiles you are not connected with yet. Add them to see when they are online or listening.</p>
            </div>
            {data.suggestions.length === 0 ? (
              <div className="card-soft px-4 py-5 text-sm text-[var(--text-2)]">No other profiles to suggest right now. New profiles appear here as soon as someone creates one on this host.</div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                {data.suggestions.map((person) => (
                  <div key={person.id} className="card-soft flex items-center gap-3 p-3.5">
                    <Avatar user={person} size="md" online={person.online} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{person.username}</p>
                      <p className="mt-0.5 text-[11px] text-[var(--text-2)]">{person.online ? 'Online now' : 'Offline'}</p>
                    </div>
                    <button type="button" className="btn btn-secondary btn-sm shrink-0" disabled={addingId !== null} onClick={() => void addSuggestion(person)}>
                      {addingId === person.id ? <Spinner size={13} /> : <UserPlus size={13} />} Add
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right rail */}
        <aside className="space-y-5">
          {data.outgoing.length > 0 && (
            <section className="card p-5">
              <h2 className="flex items-center gap-2 font-display text-base font-semibold">
                <Clock3 size={16} className="text-amber-300" /> Waiting for a reply
              </h2>
              <div className="mt-3 space-y-2">
                {data.outgoing.map((request) => (
                  <div key={request.id} className="flex items-center gap-3 rounded-2xl border p-2.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                    <Avatar user={request.to} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{request.to.username}</p>
                      <p className="text-[10px] text-[var(--text-3)]">Request sent {timeAgo(request.createdAt)}</p>
                    </div>
                    <span className="chip !py-0.5 text-[10px]">Pending</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card p-5">
            <h2 className="font-display text-base font-semibold">Listening together</h2>
            <div className="mt-3 space-y-3 text-sm">
              <div className="flex gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-violet-500/12 text-violet-300">
                  <Headphones size={15} />
                </span>
                <div>
                  <p className="font-medium">Friends listening</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-2)]">When a friend is in a public room, you will see a Join room button next to their name.</p>
                </div>
              </div>
              <div className="flex gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-500/12 text-blue-300">
                  <Lock size={15} />
                </span>
                <div>
                  <p className="font-medium">Private rooms stay private</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-2)]">Private, password protected, scheduled or full rooms show “Invite only”. Ask your friend for the code or QR.</p>
                </div>
              </div>
            </div>
            <Link to="/rooms" className="btn btn-secondary btn-sm mt-4 w-full justify-center">
              Discover public rooms <ArrowRight size={14} />
            </Link>
          </section>

          <section className="rounded-3xl border border-violet-400/20 bg-violet-500/[0.07] p-4">
            <p className="text-xs font-semibold text-violet-200">Local-only social</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-2)]">Friends, requests and presence are stored on this SyncUp host and live only on your local network. Nothing is sent to an external social service.</p>
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={removeTarget ? `Remove ${removeTarget.username}?` : 'Remove friend?'}
        message="You will both be removed from each other’s friend list. You can add each other again later with a new request."
        confirmLabel={removing ? 'Removing…' : 'Remove friend'}
        danger
        busy={removing}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => void confirmRemove()}
      />
    </div>
  );
}
