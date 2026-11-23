/**
 * Stage 5 probe for monkeytype PR 8166 (fix: unlink users on deletion).
 *
 * Runs in the project's integration project: real MongoDB and real Redis from the suite's
 * Testcontainers, the real Express app, the real george-tasks BullMQ queue. Only Firebase is
 * replaced (token verification and account deletion), as in every controller test here.
 *
 * Invariant: when an account linked to a Discord user is deleted, the Discord bot ("George")
 * must be told to unlink it, otherwise the Discord account keeps the roles and the link to a
 * uid that no longer exists.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { Queue } from "bullmq";
import { ObjectId } from "mongodb";
import app from "../../../src/app";
import * as AuthUtils from "../../../src/utils/auth";
import * as UserDAL from "../../../src/dal/user";
import GeorgeQueue from "../../../src/queues/george-queue";
import { redisSetup } from "../redis";
import { getConnection } from "../../../src/init/redis";

const QUEUE_NAME = "george-tasks";
const DISCORD_ID = "123456789012345678";

describe("deleting an account linked to Discord", () => {
  let uid: string;
  let reader: Queue;

  beforeAll(async () => {
    await redisSetup();
    const connection = getConnection();
    if (!connection) throw new Error("redis not connected");
    GeorgeQueue.init(connection);
    reader = new Queue(QUEUE_NAME, { connection: connection.duplicate() });
    // Firebase is external: accept the bearer token as this uid and let the account delete succeed
    vi.spyOn(AuthUtils, "deleteUser").mockResolvedValue();
  });

  afterAll(async () => {
    await reader.close();
  });

  beforeEach(async () => {
    await reader.drain(true);
    uid = new ObjectId().toHexString();
    vi.spyOn(AuthUtils, "verifyIdToken").mockResolvedValue({
      uid,
      email: "probe@example.com",
      iat: Math.floor(Date.now() / 1000),
    } as never);
    await UserDAL.addUser("probeuser", "probe@example.com", uid);
    await UserDAL.linkDiscord(uid, DISCORD_ID, "avatar");
  });

  async function georgeJobs(): Promise<{ name: string; data: unknown }[]> {
    const jobs = await reader.getJobs(["waiting", "delayed", "active", "completed", "failed"]);
    return jobs.map((j) => ({ name: j.name, data: j.data }));
  }

  it("removes the user from the database", async () => {
    expect((await UserDAL.getUser(uid, "probe")).discordId).toBe(DISCORD_ID);

    await request(app)
      .delete("/users")
      .set("Authorization", `Bearer ${uid}`)
      .expect(200);

    await expect(UserDAL.getUser(uid, "probe")).rejects.toThrow();
  });

  it("tells George to unlink the Discord account", async () => {
    await request(app)
      .delete("/users")
      .set("Authorization", `Bearer ${uid}`)
      .expect(200);

    const jobs = await georgeJobs();
    expect(jobs).toContainEqual({
      name: "unlinkDiscord",
      data: { name: "unlinkDiscord", args: [DISCORD_ID, uid] },
    });
  });

  it("sends no unlink task for an account that was never linked", async () => {
    await UserDAL.unlinkDiscord(uid);

    await request(app)
      .delete("/users")
      .set("Authorization", `Bearer ${uid}`)
      .expect(200);

    expect((await georgeJobs()).filter((j) => j.name === "unlinkDiscord")).toEqual([]);
  });
});
