import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Express, Request, Response } from "express";
import { comments, postLikes, posts } from "../drizzle/schema";
import { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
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

const listeners = new Set<Response>();
const visitorIdPattern = /^[0-9a-z-]{16,64}$/i;
const examplePosts = [
  { authorId: "00000000-0000-4000-8000-000000000001", authorName: "Maya Chen", body: "A small reminder: you don't have to have it all figured out to take the next good step. 🌱" },
  { authorId: "00000000-0000-4000-8000-000000000002", authorName: "Noah Rivera", body: "What is one tiny thing that made today a little better? Mine was a really good cup of tea." },
  { authorId: "00000000-0000-4000-8000-000000000003", authorName: "Iris Park", body: "I love spaces where a quick hello can turn into a whole conversation. Glad to be here." },
];

function getDatabase() {
  return getDb().then(db => {
    if (!db) throw new Error("The community database is not available yet.");
    return db;
  });
}

function validVisitorId(value: unknown): value is string {
  return typeof value === "string" && visitorIdPattern.test(value);
}

function readIdentity(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const input = body as Record<string, unknown>;
  const visitorId = input.visitorId;
  const authorName = typeof input.authorName === "string" ? input.authorName.trim().slice(0, 24) : "";
  if (!validVisitorId(visitorId) || authorName.length < 1) return null;
  return { visitorId, authorName };
}

function readText(value: unknown) {
  if (typeof value !== "string") return null;
  const body = value.trim();
  return body.length > 0 && body.length <= 280 ? body : null;
}

function postIdFromRequest(req: Request) {
  const id = Number(req.params.postId);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function broadcast(event: Record<string, unknown>) {
  const packet = `event: change\ndata: ${JSON.stringify(event)}\n\n`;
  for (const response of listeners) {
    try {
      response.write(packet);
    } catch {
      listeners.delete(response);
    }
  }
}

async function ensureWelcomePosts(db: Db) {
  const [existing] = await db.select({ id: posts.id }).from(posts).limit(1);
  if (existing) return;
  await db.insert(posts).values(examplePosts);
}

async function getFeed(visitorId?: string): Promise<FeedPost[]> {
  const db = await getDatabase();
  await ensureWelcomePosts(db);
  const rows = await db
    .select({
      id: posts.id,
      authorId: posts.authorId,
      authorName: posts.authorName,
      body: posts.body,
      createdAt: posts.createdAt,
    })
    .from(posts)
    .orderBy(desc(posts.createdAt), desc(posts.id))
    .limit(60);

  if (rows.length === 0) return [];
  const ids = rows.map(row => row.id);
  const [likeRows, commentRows, myLikes] = await Promise.all([
    db.select({ postId: postLikes.postId, count: sql<number>`count(*)` })
      .from(postLikes).where(inArray(postLikes.postId, ids)).groupBy(postLikes.postId),
    db.select({ postId: comments.postId, count: sql<number>`count(*)` })
      .from(comments).where(inArray(comments.postId, ids)).groupBy(comments.postId),
    visitorId
      ? db.select({ postId: postLikes.postId }).from(postLikes)
        .where(and(eq(postLikes.visitorId, visitorId), inArray(postLikes.postId, ids)))
      : Promise.resolve([] as { postId: number }[]),
  ]);
  const likesByPost = new Map(likeRows.map(row => [row.postId, Number(row.count)]));
  const commentsByPost = new Map(commentRows.map(row => [row.postId, Number(row.count)]));
  const likedIds = new Set(myLikes.map(row => row.postId));

  return rows.map(row => ({
    ...row,
    createdAt: new Date(row.createdAt).toISOString(),
    likeCount: likesByPost.get(row.id) ?? 0,
    commentCount: commentsByPost.get(row.id) ?? 0,
    liked: likedIds.has(row.id),
  }));
}

async function getLikeCount(db: Db, id: number) {
  const [row] = await db.select({ count: sql<number>`count(*)` })
    .from(postLikes).where(eq(postLikes.postId, id));
  return Number(row?.count ?? 0);
}

async function getCommentCount(db: Db, id: number) {
  const [row] = await db.select({ count: sql<number>`count(*)` })
    .from(comments).where(eq(comments.postId, id));
  return Number(row?.count ?? 0);
}

function sendFailure(res: Response, error: unknown) {
  console.error("[MiniLoop API]", error);
  res.status(500).json({ error: "Something went wrong. Please try again." });
}

export function registerCommunityRoutes(app: Express) {
  app.get("/api/community/events", (_req, res) => {
    res.status(200).set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    res.write(`event: ready\ndata: ${JSON.stringify({ connected: true })}\n\n`);
    listeners.add(res);
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(": heartbeat\n\n");
    }, 25_000);
    heartbeat.unref();
    res.on("close", () => {
      clearInterval(heartbeat);
      listeners.delete(res);
    });
  });

  app.get("/api/community/posts", async (req, res) => {
    try {
      const visitorId = validVisitorId(req.query.visitorId) ? req.query.visitorId : undefined;
      res.json({ posts: await getFeed(visitorId) });
    } catch (error) {
      sendFailure(res, error);
    }
  });

  app.post("/api/community/posts", async (req, res) => {
    const identity = readIdentity(req.body);
    const body = readText(req.body?.body);
    if (!identity || !body) {
      res.status(400).json({ error: "Add a name and a post between 1 and 280 characters." });
      return;
    }
    try {
      const db = await getDatabase();
      const result = await db.insert(posts).values({
        authorId: identity.visitorId,
        authorName: identity.authorName,
        body,
      });
      const id = Number(result[0].insertId);
      const [created] = await db.select().from(posts).where(eq(posts.id, id)).limit(1);
      if (!created) throw new Error("Post was saved but could not be reloaded.");
      const post: FeedPost = {
        ...created,
        createdAt: new Date(created.createdAt).toISOString(),
        likeCount: 0,
        commentCount: 0,
        liked: false,
      };
      broadcast({ type: "post", post });
      res.status(201).json({ post });
    } catch (error) {
      sendFailure(res, error);
    }
  });

  app.put("/api/community/posts/:postId/like", async (req, res) => {
    const id = postIdFromRequest(req);
    const identity = readIdentity(req.body);
    if (!id || !identity || typeof req.body?.liked !== "boolean") {
      res.status(400).json({ error: "Choose whether to like this post." });
      return;
    }
    try {
      const db = await getDatabase();
      const [post] = await db.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).limit(1);
      if (!post) {
        res.status(404).json({ error: "That post is no longer available." });
        return;
      }
      if (req.body.liked) {
        await db.insert(postLikes).values({ postId: id, visitorId: identity.visitorId })
          .onDuplicateKeyUpdate({ set: { visitorId: identity.visitorId } });
      } else {
        await db.delete(postLikes).where(and(
          eq(postLikes.postId, id),
          eq(postLikes.visitorId, identity.visitorId),
        ));
      }
      const likeCount = await getLikeCount(db, id);
      broadcast({ type: "like", postId: id, likeCount });
      res.json({ postId: id, likeCount, liked: req.body.liked });
    } catch (error) {
      sendFailure(res, error);
    }
  });

  app.get("/api/community/posts/:postId/comments", async (req, res) => {
    const id = postIdFromRequest(req);
    if (!id) {
      res.status(400).json({ error: "That post ID is not valid." });
      return;
    }
    try {
      const db = await getDatabase();
      const rows = await db.select().from(comments).where(eq(comments.postId, id))
        .orderBy(asc(comments.createdAt), asc(comments.id)).limit(50);
      res.json({ comments: rows.map(row => ({ ...row, createdAt: new Date(row.createdAt).toISOString() })) });
    } catch (error) {
      sendFailure(res, error);
    }
  });

  app.post("/api/community/posts/:postId/comments", async (req, res) => {
    const id = postIdFromRequest(req);
    const identity = readIdentity(req.body);
    const body = readText(req.body?.body);
    if (!id || !identity || !body) {
      res.status(400).json({ error: "Add a name and a comment between 1 and 280 characters." });
      return;
    }
    try {
      const db = await getDatabase();
      const [parent] = await db.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).limit(1);
      if (!parent) {
        res.status(404).json({ error: "That post is no longer available." });
        return;
      }
      const result = await db.insert(comments).values({
        postId: id,
        authorId: identity.visitorId,
        authorName: identity.authorName,
        body,
      });
      const commentId = Number(result[0].insertId);
      const [created] = await db.select().from(comments).where(eq(comments.id, commentId)).limit(1);
      if (!created) throw new Error("Comment was saved but could not be reloaded.");
      const comment: FeedComment = { ...created, createdAt: new Date(created.createdAt).toISOString() };
      const commentCount = await getCommentCount(db, id);
      broadcast({ type: "comment", postId: id, comment, commentCount });
      res.status(201).json({ comment, commentCount });
    } catch (error) {
      sendFailure(res, error);
    }
  });
}
