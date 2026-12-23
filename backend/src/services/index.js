import { connect } from '../db.js';
import { createVault } from '../lib/crypto.js';
import { Keystore } from '../lib/keystore.js';
import { createEventLog } from '../lib/siem.js';
import { TsaClient } from '../lib/tsa.js';
import { Attempts } from './attempts.js';
import { Audit } from './audit.js';
import { Delegations } from './delegations.js';
import { Evidence } from './evidence.js';
import { Mfa } from './mfa.js';
import { Policies } from './policies.js';
import { Requests } from './requests.js';
import { Risk } from './risk.js';
import { Sessions } from './sessions.js';
import { Tokens } from './tokens.js';
import { Users } from './users.js';

/** Build every service once. Each one receives the shared object and uses what it needs. */
export async function createServices(config) {
  const db = await connect(config.mongoUrl);
  const vault = createVault(config.masterKey);
  const keys = await Keystore.load(db.main, vault);
  const tsa = new TsaClient(config.tsa);
  const eventLog = createEventLog(config);

  const s = { config, db, vault, keys, tsa };
  s.audit = new Audit({ db, keys, tsa, onEvent: eventLog.write });
  s.attempts = new Attempts(s);
  s.users = new Users(s);
  s.sessions = new Sessions(s);
  s.mfa = new Mfa(s);
  s.tokens = new Tokens(s);
  s.policies = new Policies(s);
  s.delegations = new Delegations(s);
  s.risk = new Risk(s);
  s.requests = new Requests(s);
  s.evidence = new Evidence(s);
  s.close = async () => { eventLog.close(); await db.close(); };
  return s;
}
