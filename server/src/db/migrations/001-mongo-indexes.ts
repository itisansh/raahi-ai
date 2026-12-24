import { initializeTripFinance } from "./002-trip-finance";
import type { MongoDatabase } from "../connection";

async function dropIndexIfExists(collection: { dropIndex(name: string): Promise<unknown> }, name: string) {
  try {
    await collection.dropIndex(name);
  } catch (error) {
    // MongoDB error code 27 is IndexNotFound; ignore so concurrent rolling-deploy startups remain idempotent.
    if ((error as { code?: number })?.code === 27) return;
    throw error;
  }
}

/** Additive and repeatable. Never syncIndexes(): existing indexes are not dropped. */
export async function initializeMongo(database: MongoDatabase) {
  const db = database.connection.db!;
  const messagesCollection = database.models.messages.collection;
  const legacyGlobalSeqIndexNames: string[] = [];

  // Upgrade legacy agent_messages indexes so per-trip sequence counters do not collide across trips.
  if (await db.listCollections({ name: messagesCollection.collectionName }).hasNext()) {
    const existingIndexes = await messagesCollection.indexes();
    for (const index of existingIndexes) {
      if (!index.name) continue;
      const keys = Object.keys(index.key);
      const isLegacyGlobalSeq = keys.length === 1 && index.key.seq === 1 && index.unique === true;
      const isLegacyNonUniqueTripSeq =
        keys.length === 2 &&
        keys[0] === "tripId" &&
        keys[1] === "seq" &&
        index.key.tripId === 1 &&
        index.key.seq === 1 &&
        !index.unique;
      if (isLegacyNonUniqueTripSeq) {
        // MongoDB refuses to create a unique { tripId: 1, seq: 1 } index while a non-unique
        // index with the same key/name exists, so drop that legacy non-unique index first.
        await dropIndexIfExists(messagesCollection, index.name);
      } else if (isLegacyGlobalSeq) {
        // Defer dropping legacy global unique seq_1 until after unique { tripId: 1, seq: 1 }
        // has been created below (create-before-drop for zero-downtime rolling deploys).
        legacyGlobalSeqIndexNames.push(index.name);
      }
    }
  }

  // Upgrade legacy planning_proposals TTL index from { resultTripId: null } to { resultTripId: { $type: "null" } }
  // before createIndexes(), otherwise MongoDB rejects the changed partialFilterExpression with IndexOptionsConflict.
  const proposalsCollection = database.models.proposals.collection;
  if (await db.listCollections({ name: proposalsCollection.collectionName }).hasNext()) {
    const proposalIndexes = await proposalsCollection.indexes();
    for (const index of proposalIndexes) {
      if (!index.name) continue;
      const keys = Object.keys(index.key);
      const filter = index.partialFilterExpression;
      const filterKeys = filter ? Object.keys(filter) : [];
      const isLegacyProposalTtl =
        keys.length === 1 &&
        index.key.expiresAt === 1 &&
        index.expireAfterSeconds === 0 &&
        filterKeys.length === 1 &&
        filter?.resultTripId === null;
      if (isLegacyProposalTtl) {
        await dropIndexIfExists(proposalsCollection, index.name);
      }
    }
  }

  for (const model of Object.values(database.models)) {
    await model.createCollection();
    await model.createIndexes();
  }

  // Drop legacy global unique seq_1 ONLY AFTER unique { tripId: 1, seq: 1 } has been created.
  // Code 27 (IndexNotFound) is ignored so repeated or concurrent startups remain idempotent.
  for (const indexName of legacyGlobalSeqIndexNames) {
    await dropIndexIfExists(messagesCollection, indexName);
  }

  await database.models.proposals.collection.createIndex({ contextTripId: 1, resultTripId: 1, approvedAt: -1 });
  await database.models.proposals.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, partialFilterExpression: { resultTripId: { $type: "null" } } });
  for (const name of ["user", "account", "session", "verification", "twoFactor", "mongo_migrations"]) {
    if (!(await db.listCollections({ name }).hasNext())) await db.createCollection(name);
  }
  await db.collection("user").createIndex({ email: 1 }, { unique: true });
  await db.collection("account").createIndex({ providerId: 1, accountId: 1 }, { unique: true });
  await db.collection("account").createIndex({ userId: 1 });
  await db.collection("session").createIndex({ token: 1 }, { unique: true });
  await db.collection("session").createIndex({ userId: 1 });
  await db.collection("verification").createIndex({ identifier: 1 });
  await db.collection("twoFactor").createIndex({ userId: 1 });
  await db.collection("twoFactor").createIndex({ secret: 1 });
  const tripMaxSeqs = await database.models.messages.aggregate<{ _id: string; maxSeq: number }>([
    { $group: { _id: "$tripId", maxSeq: { $max: "$seq" } } },
  ]);
  for (const { _id: tripId, maxSeq } of tripMaxSeqs) {
    // Use $max so restarts or overlapping rolling-deploy writes can never rewind a higher counter.
    await database.models.counters.updateOne(
      { name: `agent_messages:${tripId}` },
      { $setOnInsert: { _id: crypto.randomUUID() }, $max: { value: maxSeq } },
      { upsert: true, runValidators: true },
    );
  }
  await db.collection("mongo_migrations").createIndex({ name: 1 }, { unique: true });
  await db.collection("mongo_migrations").updateOne({ name: "001-mongo-indexes" }, { $setOnInsert: { appliedAt: new Date() } }, { upsert: true });
  await initializeTripFinance(database);
}
