#!/usr/bin/env node
// Create (or update) a dashboard login directly in MongoDB.
//
//   node scripts/add-user.js --username rahim --name "Rahim" --role editor --buyers matalan
//   node scripts/add-user.js --list
//
// The password is generated when omitted; copy it from the output and change it
// after the first login (Settings -> My password). You can pass your own with
// --password "..." but then it stays in your shell history.
//
// MONGODB_URI (and optionally MONGODB_DB) must be set. Put them in tna-online/.env
// (gitignored) or in the environment before running.
const path = require('path');
const crypto = require('crypto');

// Load tna-online/.env when present (Node >= 20.6 also supports --env-file).
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (e) { /* no .env file */ }

const USAGE = `Usage:
  node scripts/add-user.js --username <name> --name "<Display name>" --role <owner|editor|viewer> --buyers <id,id> [--password <pw>]
  node scripts/add-user.js --update --username <name> [--name ...] [--role ...] [--buyers ...] [--password ...]
  node scripts/add-user.js --list

Options:
  --username   Login name (3-30 chars: letters, numbers, dot, dash, underscore)
  --name       Display name shown in the dashboard (defaults to the username)
  --role       owner | editor | viewer (default: viewer)
  --buyers     Buyer ids this Editor/Viewer may see, comma-separated (e.g. matalan,next). Owners see all buyers.
  --password   Password (8+ chars). Omit to generate a strong temporary one.
  --update     Update an existing user instead of creating a new one
  --list       Show existing users and exit
  --help       Show this help

Environment:
  MONGODB_URI  Required. The MongoDB connection string.
  MONGODB_DB   Optional. Database name (default: tna).`;

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return undefined;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
}
function has(name) { return process.argv.includes('--' + name); }

function tempPassword() {
  // No look-alike characters, easy to read out and type on a phone.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 16; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

(async () => {
  if (has('help') || has('-h')) { console.log(USAGE); return; }

  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set.\n\nAdd it to tna-online/.env (one line: MONGODB_URI=mongodb+srv://...) or set it in the shell, then run this again.');
    process.exitCode = 1;
    return;
  }

  const L = require('../api/_lib');

  try {
    if (has('list')) {
      const db = await L.db();
      const list = await db.collection('users').find({}).sort({ _id: 1 }).toArray();
      if (!list.length) return console.log('No users yet.');
      for (const u of list) {
        const bs = u.role === 'owner' ? 'all buyers' : (u.buyers || []).join(',') || 'no buyer';
        console.log(`${u._id.padEnd(24)} ${String(u.role).padEnd(8)} ${u.disabled ? 'disabled' : 'active'}  ${bs}${u.name ? '  (' + u.name + ')' : ''}`);
      }
      return;
    }

    // Validate everything before touching the database.
    const usernameArg = arg('username');
    const username = L.cleanUsername(typeof usernameArg === 'string' ? usernameArg : '');
    const nameArg = arg('name');
    const roleArg = arg('role');
    if (roleArg !== undefined && !L.ROLES.includes(roleArg)) throw new Error('Role must be owner, editor or viewer.');
    const givenPassword = typeof arg('password') === 'string' ? arg('password') : '';
    if (givenPassword) L.checkNewPassword(givenPassword);

    const update = has('update');
    const db = await L.db();
    const users = db.collection('users');
    const known = (await L.allBuyers()).map(b => b.id);
    const buyersArg = arg('buyers');
    const buyers = typeof buyersArg === 'string' ? [...new Set(buyersArg.split(',').map(x => x.trim().toLowerCase()).filter(Boolean))] : null;
    if (buyers) { const bad = buyers.filter(x => !known.includes(x)); if (bad.length) throw new Error('Unknown buyer: ' + bad.join(', ') + '. Known buyers: ' + known.join(', ')); }

    if (update) {
      const target = await users.findOne({ _id: username });
      if (!target) throw new Error(`User "${username}" does not exist. Run without --update to create it.`);
      const role = L.ROLES.includes(roleArg) ? roleArg : target.role;
      const displayName = typeof nameArg === 'string' ? nameArg.trim() || username : target.name || username;

      if (target.role === 'owner' && role !== 'owner' && !target.disabled) {
        const owners = await users.countDocuments({ role: 'owner', disabled: { $ne: true } });
        if (owners <= 1) throw new Error('That is the only active Owner. Make another user an Owner first (or keep this role).');
      }

      const set = { name: displayName, role };
      if (role === 'owner') set.buyers = [];
      else if (buyers && buyers.length) set.buyers = buyers;
      else if (!(target.buyers || []).length) throw new Error('Give this user at least one buyer with --buyers (known: ' + known.join(', ') + ').');
      if (givenPassword) set.pass = L.hashPassword(givenPassword);
      if (set.role !== target.role || set.name !== target.name || set.pass) set.updated = new Date();
      await users.updateOne({ _id: username }, { $set: set });
      console.log(`Updated "${username}" (${role}${displayName !== username ? ', ' + displayName : ''}).`);
      if (givenPassword) console.log('Password reset.');
      return;
    }

    const role = L.ROLES.includes(roleArg) ? roleArg : 'viewer';
    const displayName = typeof nameArg === 'string' ? nameArg.trim() || username : username;

    if (await users.findOne({ _id: username })) {
      throw new Error(`User "${username}" already exists. Use --update to change it, or choose another username.`);
    }
    if ((await users.countDocuments()) === 0 && role !== 'owner') {
      throw new Error('No users exist yet, so the first account must be an Owner. Run again with --role owner.');
    }

    if (role !== 'owner' && !(buyers && buyers.length)) throw new Error('Give this user at least one buyer with --buyers (known: ' + known.join(', ') + ').');
    const password = givenPassword || tempPassword();
    await users.insertOne({
      _id: username,
      name: displayName,
      role,
      buyers: role === 'owner' ? [] : buyers,
      pass: L.hashPassword(password),
      created: new Date(),
      createdBy: 'cli',
    });

    console.log(`\nCreated user "${username}" (${role})${displayName !== username ? ', name: ' + displayName : ''}.`);
    if (!givenPassword) {
      console.log(`Temporary password: ${password}`);
      console.log('Give it to them in person; ask them to change it after the first login.\n');
    } else {
      console.log('Password set from --password. Ask them to change it after the first login.\n');
    }
  } catch (e) {
    console.error(e.message || e);
    process.exitCode = 1;
  }
})();
