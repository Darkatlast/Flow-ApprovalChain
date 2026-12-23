import { MongoClient } from 'mongodb';

/** Two databases: `main` for working data, `audit` where our account can only find and insert. */
export async function connect(url) {
  const client = await new MongoClient(url, { ignoreUndefined: true, serverSelectionTimeoutMS: 10_000 }).connect();
  const main = client.db('approvalchain');
  const audit = client.db('approvalchain_audit');

  await Promise.all([
    audit.collection('events').createIndex({ seq: 1 }, { unique: true }),
    audit.collection('events').createIndex({ target: 1, seq: 1 }),
    audit.collection('seals').createIndex({ seq: 1 }),
    main.collection('users').createIndex({ email: 1 }, { unique: true }),
    main.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    main.collection('challenges').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    main.collection('tokens').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86_400 }),
    main.collection('attempts').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    main.collection('requests').createIndex({ ref: 1 }, { unique: true }),
    main.collection('requests').createIndex({ publicId: 1 }, { unique: true }),
    main.collection('requests').createIndex({ status: 1, createdAt: -1 }),
    main.collection('delegations').createIndex({ toId: 1, endsAt: 1 }),
    main.collection('views').createIndex({ requestId: 1, userId: 1 }),
    main.collection('alerts').createIndex({ createdAt: -1 }),
  ]);

  return { main, audit, ping: () => main.command({ ping: 1 }), close: () => client.close() };
}
