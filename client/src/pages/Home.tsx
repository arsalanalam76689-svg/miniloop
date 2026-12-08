import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CircleHelp,
  Compass,
  Heart,
  LoaderCircle,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Radio,
  Search,
  Send,
  Sparkles,
  X,
} from "lucide-react";

type FeedPost = {
  id: number;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
  likeCount: number;
  commentCount: number;
  liked: boolean;
};

type FeedComment = {
  id: number;
  postId: number;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
};

type Filter = "everyone" | "mine";

const DISPLAY_NAME_KEY = "miniloop.displayName";
const VISITOR_ID_KEY = "miniloop.visitorId";

function makeVisitorId() {
  try {
    const saved = window.localStorage.getItem(VISITOR_ID_KEY);
    if (saved) return saved;
    const created = window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    window.localStorage.setItem(VISITOR_ID_KEY, created);
    return created;
  } catch {
    return window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    credentials: "same-origin",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : "That didn't work. Try again.");
  }
  return payload as T;
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? "?").join("");
}

function colorFor(name: string) {
  const colors = ["avatar-lilac", "avatar-coral", "avatar-mint", "avatar-sky", "avatar-gold"];
  const score = [...name].reduce((total, character) => total + character.charCodeAt(0), 0);
  return colors[score % colors.length];
}

function timeAgo(value: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 45) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

function handleFor(name: string) {
  return `@${name.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 14) || "neighbor"}`;
}

function mergePost(posts: FeedPost[], incoming: FeedPost) {
  return [incoming, ...posts.filter(post => post.id !== incoming.id)]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id - a.id);
}

function mergeComment(comments: FeedComment[], incoming: FeedComment) {
  return [...comments.filter(comment => comment.id !== incoming.id), incoming]
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id - b.id);
}

function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  return <div className={`avatar ${colorFor(name)}${small ? " avatar-small" : ""}`} aria-hidden="true">{initials(name)}</div>;
}

export default function Home() {
  const [visitorId] = useState(makeVisitorId);
  const [displayName, setDisplayName] = useState(() => {
    try { return window.localStorage.getItem(DISPLAY_NAME_KEY) || "You"; } catch { return "You"; }
  });
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [composerText, setComposerText] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("everyone");
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [live, setLive] = useState(false);
  const [error, setError] = useState("");
  const [openComments, setOpenComments] = useState<number[]>([]);
  const [commentCache, setCommentCache] = useState<Record<number, FeedComment[]>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<number, string>>({});
  const [loadingComments, setLoadingComments] = useState<number[]>([]);
  const [submittingComment, setSubmittingComment] = useState<number | null>(null);
  const [pendingLikes, setPendingLikes] = useState<number[]>([]);

  const refreshFeed = useCallback(async () => {
    try {
      setError("");
      const result = await requestJson<{ posts: FeedPost[] }>(`/api/community/posts?visitorId=${encodeURIComponent(visitorId)}`);
      setPosts(current => result.posts.reduce((merged, post) => mergePost(merged, post), current.filter(post => !result.posts.some(item => item.id === post.id))));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The feed couldn't load. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [visitorId]);

  useEffect(() => {
    void refreshFeed();
  }, [refreshFeed]);

  useEffect(() => {
    const stream = new EventSource("/api/community/events");
    stream.onopen = () => setLive(true);
    stream.onerror = () => setLive(false);
    stream.addEventListener("ready", () => setLive(true));
    stream.addEventListener("change", event => {
      try {
        const message = JSON.parse((event as MessageEvent<string>).data) as {
          type: "post" | "like" | "comment";
          post?: FeedPost;
          postId?: number;
          likeCount?: number;
          comment?: FeedComment;
          commentCount?: number;
        };
        if (message.type === "post" && message.post) {
          setPosts(current => mergePost(current, message.post!));
        }
        if (message.type === "like" && message.postId) {
          setPosts(current => current.map(post => post.id === message.postId ? { ...post, likeCount: message.likeCount ?? post.likeCount } : post));
        }
        if (message.type === "comment" && message.postId && message.comment) {
          setPosts(current => current.map(post => post.id === message.postId ? { ...post, commentCount: message.commentCount ?? post.commentCount } : post));
          setCommentCache(current => ({
            ...current,
            [message.postId!]: mergeComment(current[message.postId!] ?? [], message.comment!),
          }));
        }
      } catch {
        // Ignore malformed messages; EventSource will continue receiving updates.
      }
    });
    return () => stream.close();
  }, []);

  useEffect(() => {
    try {
      if (displayName.trim()) window.localStorage.setItem(DISPLAY_NAME_KEY, displayName.trim().slice(0, 24));
    } catch {
      // The feed remains usable if browser storage is unavailable.
    }
  }, [displayName]);

  const visiblePosts = useMemo(() => {
    const needle = search.trim().replace(/^#/, "").toLowerCase();
    return posts.filter(post => {
      if (filter === "mine" && post.authorId !== visitorId) return false;
      if (!needle) return true;
      return `${post.authorName} ${post.body}`.toLowerCase().includes(needle);
    });
  }, [filter, posts, search, visitorId]);

  const topicTags = useMemo(() => {
    const tags = posts.flatMap(post => [...post.body.matchAll(/#([\p{L}\p{N}_-]+)/gu)].map(match => match[1].toLowerCase()));
    return [...new Set(tags)].slice(0, 4);
  }, [posts]);

  const handlePublish = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = composerText.trim();
    const authorName = displayName.trim().slice(0, 24) || "You";
    if (!body || !authorName || posting) return;
    setPosting(true);
    setError("");
    try {
      const result = await requestJson<{ post: FeedPost }>("/api/community/posts", {
        method: "POST",
        body: JSON.stringify({ visitorId, authorName, body }),
      });
      setPosts(current => mergePost(current, result.post));
      setComposerText("");
      setFilter("everyone");
      setSearch("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your post couldn't be shared. Try again.");
    } finally {
      setPosting(false);
    }
  };

  const toggleLike = async (post: FeedPost) => {
    if (pendingLikes.includes(post.id)) return;
    const nextLiked = !post.liked;
    setPendingLikes(current => [...current, post.id]);
    setPosts(current => current.map(item => item.id === post.id
      ? { ...item, liked: nextLiked, likeCount: Math.max(0, item.likeCount + (nextLiked ? 1 : -1)) }
      : item));
    try {
      const result = await requestJson<{ likeCount: number; liked: boolean }>(`/api/community/posts/${post.id}/like`, {
        method: "PUT",
        body: JSON.stringify({ visitorId, authorName: displayName.trim().slice(0, 24) || "You", liked: nextLiked }),
      });
      setPosts(current => current.map(item => item.id === post.id
        ? { ...item, liked: result.liked, likeCount: result.likeCount }
        : item));
    } catch (reason) {
      setPosts(current => current.map(item => item.id === post.id ? post : item));
      setError(reason instanceof Error ? reason.message : "That like didn't stick. Try again.");
    } finally {
      setPendingLikes(current => current.filter(id => id !== post.id));
    }
  };

  const toggleComments = async (postId: number) => {
    const isOpen = openComments.includes(postId);
    setOpenComments(current => isOpen ? current.filter(id => id !== postId) : [...current, postId]);
    if (isOpen || commentCache[postId] || loadingComments.includes(postId)) return;
    setLoadingComments(current => [...current, postId]);
    try {
      const result = await requestJson<{ comments: FeedComment[] }>(`/api/community/posts/${postId}/comments`);
      setCommentCache(current => ({ ...current, [postId]: result.comments }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Comments couldn't load.");
    } finally {
      setLoadingComments(current => current.filter(id => id !== postId));
    }
  };

  const submitComment = async (event: React.FormEvent<HTMLFormElement>, postId: number) => {
    event.preventDefault();
    const body = commentDrafts[postId]?.trim() ?? "";
    const authorName = displayName.trim().slice(0, 24) || "You";
    if (!body || !authorName || submittingComment === postId) return;
    setSubmittingComment(postId);
    setError("");
    try {
      const result = await requestJson<{ comment: FeedComment; commentCount: number }>(`/api/community/posts/${postId}/comments`, {
        method: "POST",
        body: JSON.stringify({ visitorId, authorName, body }),
      });
      setCommentCache(current => ({ ...current, [postId]: mergeComment(current[postId] ?? [], result.comment) }));
      setPosts(current => current.map(post => post.id === postId ? { ...post, commentCount: result.commentCount } : post));
      setCommentDrafts(current => ({ ...current, [postId]: "" }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your reply couldn't be shared. Try again.");
    } finally {
      setSubmittingComment(null);
    }
  };

  const setTopicSearch = (tag: string) => {
    setSearch(tag);
    setFilter("everyone");
    document.getElementById("feed")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const currentName = displayName.trim() || "You";
  const myPostCount = posts.filter(post => post.authorId === visitorId).length;
  const totalComments = posts.reduce((sum, post) => sum + post.commentCount, 0);

  return (
    <div className="site-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="MiniLoop home">
          <span className="brand-mark"><span /><span /><span /></span>
          <span className="brand-name">mini<span>loop</span></span>
        </a>
        <label className="top-search">
          <Search size={17} strokeWidth={1.8} />
          <input aria-label="Search the community" placeholder="Search the little things..." value={search} onChange={event => setSearch(event.target.value)} />
          {search && <button type="button" className="search-clear" aria-label="Clear search" onClick={() => setSearch("")}><X size={15} /></button>}
        </label>
        <div className="top-actions">
          <div className={`connection-pill${live ? " is-live" : ""}`} aria-live="polite">
            <span className="connection-dot" />
            <span>{live ? "Live" : "Connecting"}</span>
          </div>
          <Avatar name={currentName} small />
        </div>
      </header>

      <div className="page-layout" id="top">
        <aside className="left-sidebar">
          <div className="side-label">YOUR LITTLE CORNER</div>
          <button className={`nav-item${filter === "everyone" ? " nav-active" : ""}`} onClick={() => setFilter("everyone")}>
            <Compass size={19} strokeWidth={1.8} /> <span>Community</span><span className="nav-arrow">↗</span>
          </button>
          <button className={`nav-item${filter === "mine" ? " nav-active" : ""}`} onClick={() => setFilter("mine")}>
            <Heart size={19} strokeWidth={1.8} /> <span>My posts</span>
            <span className="nav-count">{myPostCount}</span>
          </button>
          <a className="nav-item" href="#about-community"><CircleHelp size={19} strokeWidth={1.8} /><span>About MiniLoop</span></a>

          <div className="sidebar-note">
            <div className="note-icon"><Sparkles size={17} /></div>
            <p>Good things grow when we share them.</p>
            <span>Be kind. Be curious. Be you.</span>
          </div>
          <div className="sidebar-bottom"><span className="tiny-logo">m.</span><span>A smaller, softer social.</span></div>
        </aside>

        <main className="feed-column" id="feed">
          <section className="feed-intro">
            <div className="intro-copy">
              <div className="eyebrow"><span className="eyebrow-line" /> A LITTLE SPACE TO SHARE</div>
              <h1>Good things,<br /><em>in the moment.</em></h1>
              <p>A friendly feed for the thoughts, joys, and small updates in between.</p>
            </div>
            <div className="intro-stamp" aria-hidden="true"><span>the</span><strong>loop</strong><span>is open</span><ArrowDownRight size={18} /></div>
          </section>

          <form className="composer card-surface" onSubmit={handlePublish}>
            <div className="composer-top">
              <Avatar name={currentName} />
              <div className="composer-content">
                <div className="composer-name-row"><span>Posting as</span><span className="composer-name">{currentName}</span></div>
                <textarea
                  aria-label="Write a post"
                  maxLength={280}
                  placeholder="What little thing is on your mind?"
                  value={composerText}
                  onChange={event => setComposerText(event.target.value)}
                  rows={2}
                />
              </div>
            </div>
            <div className="composer-footer">
              <span className={`character-count${composerText.length > 250 ? " count-near-limit" : ""}`}>{composerText.length}<span> / 280</span></span>
              <button className="publish-button" type="submit" disabled={posting || !composerText.trim() || !currentName}>
                {posting ? <LoaderCircle size={16} className="spin" /> : <><span>Share a thought</span><Send size={15} /></>}
              </button>
            </div>
          </form>

          {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss message"><X size={15} /></button></div>}

          <section className="feed-section" aria-label="Community feed">
            <div className="feed-toolbar">
              <div>
                <span className="section-eyebrow">HAPPENING AROUND HERE</span>
                <h2>{filter === "mine" ? "Your little world" : search ? `Looking for “${search}”` : "The community"}</h2>
              </div>
              <div className="filter-control" role="group" aria-label="Choose feed">
                <button className={filter === "everyone" ? "filter-selected" : ""} onClick={() => setFilter("everyone")}>Everyone</button>
                <button className={filter === "mine" ? "filter-selected" : ""} onClick={() => setFilter("mine")}>Mine</button>
              </div>
            </div>

            {loading ? (
              <div className="loading-feed"><LoaderCircle size={20} className="spin" /><span>Finding the latest little things…</span></div>
            ) : visiblePosts.length === 0 ? (
              <div className="empty-state card-surface">
                <div className="empty-icon"><Sparkles size={21} /></div>
                <h3>{search ? "No little things found" : filter === "mine" ? "Your page is a blank page" : "A quiet moment"}</h3>
                <p>{search ? "Try another word or clear your search." : filter === "mine" ? "Share your first thought and it will show up here." : "Be the first to add a little something to the timeline."}</p>
                {search ? <button className="text-button" onClick={() => setSearch("")}>Clear search</button> : filter === "mine" ? <button className="text-button" onClick={() => { setFilter("everyone"); document.querySelector(".composer textarea")?.scrollIntoView({ behavior: "smooth", block: "center" }); }}>Back to the community</button> : null}
              </div>
            ) : (
              <div className="post-list">
                {visiblePosts.map(post => {
                  const commentsOpen = openComments.includes(post.id);
                  const commentsLoading = loadingComments.includes(post.id);
                  const drafts = commentDrafts[post.id] ?? "";
                  return (
                    <article className="post-card card-surface" key={post.id}>
                      <div className="post-topline">
                        <Avatar name={post.authorName} />
                        <div className="post-author">
                          <div className="author-name-line"><strong>{post.authorName}</strong><span className="author-handle">{handleFor(post.authorName)}</span></div>
                          <span className="post-time" title={new Date(post.createdAt).toLocaleString()}>{timeAgo(post.createdAt)}</span>
                        </div>
                        <span className="more-button" aria-hidden="true"><MoreHorizontal size={19} /></span>
                      </div>
                      <p className="post-copy">{post.body}</p>
                      <div className="post-actions">
                        <button className={`action-button like-action${post.liked ? " liked" : ""}`} onClick={() => void toggleLike(post)} disabled={pendingLikes.includes(post.id)} aria-label={`${post.liked ? "Unlike" : "Like"} post`} aria-pressed={post.liked}>
                          <Heart size={17} strokeWidth={1.8} fill={post.liked ? "currentColor" : "none"} />
                          <span>{post.likeCount || "Like"}</span>
                        </button>
                        <button className={`action-button${commentsOpen ? " comment-action-active" : ""}`} onClick={() => void toggleComments(post.id)} aria-expanded={commentsOpen}>
                          <MessageCircle size={17} strokeWidth={1.8} /><span>{post.commentCount || "Reply"}</span>
                        </button>
                        <span className="post-kind"><span className="post-kind-dot" /> a little update</span>
                      </div>
                      {commentsOpen && (
                        <div className="comments-panel">
                          {commentsLoading ? <div className="comments-loading"><LoaderCircle size={15} className="spin" /> Loading replies…</div> : (commentCache[post.id] ?? []).length > 0 ? (
                            <div className="comment-list">
                              {commentCache[post.id].map(comment => (
                                <div className="comment-row" key={comment.id}>
                                  <Avatar name={comment.authorName} small />
                                  <div className="comment-bubble"><div><strong>{comment.authorName}</strong><span>{timeAgo(comment.createdAt)}</span></div><p>{comment.body}</p></div>
                                </div>
                              ))}
                            </div>
                          ) : <p className="no-comments">No replies yet. Start the conversation.</p>}
                          <form className="comment-form" onSubmit={event => void submitComment(event, post.id)}>
                            <Avatar name={currentName} small />
                            <input
                              aria-label={`Reply to ${post.authorName}'s post`}
                              maxLength={280}
                              placeholder="Add a kind reply…"
                              value={drafts}
                              onChange={event => setCommentDrafts(current => ({ ...current, [post.id]: event.target.value }))}
                            />
                            <button className="comment-send" type="submit" aria-label="Send reply" disabled={!drafts.trim() || submittingComment === post.id}>
                              {submittingComment === post.id ? <LoaderCircle size={16} className="spin" /> : <Send size={15} />}
                            </button>
                          </form>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
            {visiblePosts.length > 0 && <div className="end-of-feed"><span /> That's the loop for now <span /></div>}
          </section>
        </main>

        <aside className="right-sidebar">
          <section className="side-card profile-card">
            <div className="side-card-heading"><span>YOUR PROFILE</span><span className="profile-sparkle"><Sparkles size={14} /></span></div>
            <div className="profile-person"><Avatar name={currentName} /><div><strong>{currentName}</strong><span>{handleFor(currentName)}</span></div></div>
            <label className="profile-edit-label" htmlFor="display-name">YOUR DISPLAY NAME</label>
            <input id="display-name" className="name-input" maxLength={24} value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="Choose a name" />
            <div className="profile-footnote"><Check size={13} /> Saved on this device</div>
          </section>

          <section className="pulse-card">
            <div className="pulse-heading"><div><span className="section-eyebrow">THE LITTLE PULSE</span><h3>Right now</h3></div><div className="pulse-icon"><Radio size={18} /></div></div>
            <div className="pulse-metrics"><div><strong>{posts.length}</strong><span>little updates</span></div><div><strong>{totalComments}</strong><span>kind replies</span></div></div>
            <div className="pulse-live"><span className={`connection-dot${live ? "" : " dot-muted"}`} />{live ? "The feed is moving live" : "Reconnecting to the feed"}</div>
          </section>

          <section className="side-card topics-card">
            <div className="side-card-heading"><span>IN THE LOOP</span><span className="topics-mark">#</span></div>
            {topicTags.length > 0 ? (
              <div className="topic-list">{topicTags.map((tag, index) => <button key={tag} className="topic-row" onClick={() => setTopicSearch(tag)}><span className="topic-number">0{index + 1}</span><span><strong>#{tag}</strong><small>Find the conversation</small></span><ArrowUpRight size={15} /></button>)}</div>
            ) : (
              <div className="topics-empty"><span className="topic-hash">#</span><p>Hashtags from the community will find a home here.</p></div>
            )}
          </section>

          <section className="kindness-card" id="about-community">
            <div className="kindness-icon"><Sparkles size={16} /></div>
            <h3>Keep it human.</h3>
            <p>MiniLoop is a public community feed. Share thoughtfully, and leave room for everyone.</p>
            <div className="kindness-line" />
            <span>ONE SMALL THOUGHT AT A TIME</span>
          </section>
          <footer className="site-footer"><a href="#top">MiniLoop</a><span>·</span><span>A little less noise.</span></footer>
        </aside>
      </div>

      <button className="mobile-compose" onClick={() => document.querySelector(".composer textarea")?.scrollIntoView({ behavior: "smooth", block: "center" })} aria-label="Write a post"><Plus size={21} /></button>
    </div>
  );
}
