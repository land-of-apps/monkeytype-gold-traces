import { describe, it, expect, afterEach } from "vitest";
import { ObjectId } from "mongodb";
import * as UserDal from "../../../src/dal/user";
import * as LeaderboardsDal from "../../../src/dal/leaderboards";
import * as DB from "../../../src/init/db";
import { LbPersonalBests } from "../../../src/utils/pb";
import { pb } from "../../__testData__/users";
import { createConnection } from "../../__testData__/connections";
import type { PersonalBest } from "@monkeytype/schemas/shared";
import type { Result } from "@monkeytype/schemas/results";

describe("friends leaderboard count and personal best write", () => {
  afterEach(async () => {
    await DB.collection("users").deleteMany({});
    await DB.collection("connections").deleteMany({});
  });

  it("counts a player with no friends as one entry on their own friends leaderboard", async () => {
    await createUser(lbBests(undefined, pb(105)));
    const me = await createUser(lbBests(undefined, pb(95)));
    await LeaderboardsDal.update("time", "60", "english");

    expect(await LeaderboardsDal.getCount("time", "60", "english", me.uid)).toEqual(1);
  });

  it("lists and ranks a player with no friends on their own friends leaderboard", async () => {
    await createUser(lbBests(undefined, pb(105)));
    const me = await createUser(lbBests(undefined, pb(95)));
    await LeaderboardsDal.update("time", "60", "english");

    const entries = await LeaderboardsDal.get("time", "60", "english", 0, 50, false, me.uid);
    const rank = await LeaderboardsDal.getRank("time", "60", "english", me.uid, true);
    expect(rank).toEqual(expect.objectContaining({ uid: me.uid, friendsRank: 1 }));
    expect(entries).toEqual([expect.objectContaining({ uid: me.uid })]);
  });

  it("counts the player and one accepted friend as two", async () => {
    const friend = await createUser(lbBests(undefined, pb(105)));
    await createUser(lbBests(undefined, pb(100)));
    const me = await createUser(lbBests(undefined, pb(95)));
    await LeaderboardsDal.update("time", "60", "english");
    await createConnection({ initiatorUid: me.uid, receiverUid: friend.uid, status: "accepted" });

    expect(await LeaderboardsDal.getCount("time", "60", "english", me.uid)).toEqual(2);
  });

  it("stores the new personal best and its leaderboard entry together", async () => {
    const me = await createUser(lbBests(undefined, pb(50)));
    const result = {
      mode: "time",
      mode2: "60",
      wpm: 120,
      acc: 98,
      rawWpm: 125,
      consistency: 90,
      difficulty: "normal",
      lazyMode: false,
      language: "english",
      punctuation: false,
      numbers: false,
      timestamp: Date.now(),
      funbox: [],
    } as unknown as Result;

    const isPb = await UserDal.checkIfPb(me.uid, me, result);
    expect(isPb).toBe(true);
    const stored = await UserDal.getUser(me.uid, "probe");
    expect(stored.personalBests?.time?.["60"]?.[0]?.wpm).toBe(120);
    expect(stored.lbPersonalBests?.time?.["60"]?.["english"]?.wpm).toBe(120);
  });
});

async function createUser(
  lbPersonalBests?: LbPersonalBests,
  userPartial?: Partial<UserDal.DBUser>,
): Promise<UserDal.DBUser> {
  const uid = new ObjectId().toHexString();
  await UserDal.addUser("User " + uid, uid + "@example.com", uid);
  await DB.collection<UserDal.DBUser>("users").updateOne(
    { uid },
    { $set: { timeTyping: 7200, lbPersonalBests, ...userPartial } },
  );
  return await UserDal.getUser(uid, "probe");
}

function lbBests(pb15?: PersonalBest, pb60?: PersonalBest): LbPersonalBests {
  const result: LbPersonalBests = { time: {} };
  if (pb15) result.time["15"] = { english: pb15 };
  if (pb60) result.time["60"] = { english: pb60 };
  return result;
}
