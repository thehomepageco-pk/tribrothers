const mongoose = require('mongoose');

let replicaSetKnown = null;

async function supportsTransactions() {
  if (replicaSetKnown != null) return replicaSetKnown;
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) return false;
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    replicaSetKnown = Boolean(hello && hello.setName);
  } catch (_) {
    replicaSetKnown = false;
  }
  return replicaSetKnown;
}

/**
 * Run multi-document writes in a transaction when MongoDB is a replica set.
 * Standalone MongoDB cannot commit transactions, so the same work runs directly.
 */
async function withSafeWrite(work) {
  if (!(await supportsTransactions())) return work(null);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

module.exports = { withSafeWrite, supportsTransactions };
