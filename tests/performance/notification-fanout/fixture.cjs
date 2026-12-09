const { randomUUID } = require('node:crypto')
const bcrypt = require('../../../apps/server/node_modules/bcryptjs')
const { Permission } = require('../../../apps/server/node_modules/@chat/shared')

async function seed(db) {
  const password = randomUUID()
  const hash = await bcrypt.hash(password, 8)
  const actors = Array.from({ length: 7 }, () => {
    const id = randomUUID()
    return { id, email: id + '@bench.invalid' }
  })
  const [announcer, ...chatters] = actors
  await db.query('BEGIN')
  try {
    for (const user of actors) {
      await db.query('INSERT INTO users(id, username, email, password_hash, updated_at) VALUES ($1,$1,$2,$3,now())',
        [user.id, user.email, hash])
    }
    async function room(name, members) {
      const server = randomUUID(), channel = randomUUID(), role = randomUUID()
      await db.query('INSERT INTO servers(id,name,owner_id,updated_at) VALUES ($1,$2,$3,now())', [server, name, members[0].id])
      await db.query('INSERT INTO channels(id,name,server_id,updated_at) VALUES ($1,$2,$3,now())', [channel, name, server])
      const permissions = Permission.VIEW_CHANNEL | Permission.SEND_MESSAGES | Permission.MENTION_EVERYONE
      await db.query("INSERT INTO server_roles(id,server_id,name,is_default,permissions) VALUES ($1,$2,'@everyone',true,$3)",
        [role, server, String(permissions)])
      await db.query('INSERT INTO server_members(server_id,user_id) SELECT $1,id FROM unnest($2::text[]) id',
        [server, members.map(user => user.id)])
      await db.query('INSERT INTO server_member_roles(server_id,user_id,role_id) VALUES ($1,$2,$3)', [server, members[0].id, role])
      return { server, channel }
    }
    const big = await room('Announcements', [announcer])
    await db.query(`WITH created AS (
      INSERT INTO users(id,username,email,password_hash,updated_at)
      SELECT id,id,id||'@bench.invalid','unused',now()
      FROM (SELECT gen_random_uuid()::text id FROM generate_series(1,4999)) ids RETURNING id
    ) INSERT INTO server_members(server_id,user_id) SELECT $1,id FROM created`, [big.server])
    const small = await room('Ordinary chat', chatters)
    await db.query(`INSERT INTO messages(id,channel_id,author_id,content)
      SELECT gen_random_uuid()::text,$1,$2,'History '||i FROM generate_series(1,200)i`, [small.channel, chatters[0].id])
    await db.query('COMMIT')
    return { password, actors, big: big.channel, small: small.channel }
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  }
}

module.exports = { seed }
