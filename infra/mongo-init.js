// Runs once, on an empty data directory. Creates the application's database account.
// The audit database is deliberately NOT readWrite: the app may only find and insert there,
// so neither a bug nor a stolen app credential can edit or delete history.
const password = process.env.MONGO_APP_PASSWORD;
if (!password) throw new Error('MONGO_APP_PASSWORD is not set');

const adminDb = db.getSiblingDB('admin');
adminDb.createRole({
  role: 'auditAppendOnly',
  privileges: [
    {
      resource: { db: 'approvalchain_audit', collection: '' },
      actions: ['find', 'insert', 'createIndex', 'createCollection', 'listIndexes', 'listCollections'],
    },
  ],
  roles: [],
});
adminDb.createUser({
  user: 'approvalchain',
  pwd: password,
  roles: [
    { role: 'readWrite', db: 'approvalchain' },
    { role: 'auditAppendOnly', db: 'admin' },
  ],
});
