/*
 * db.js — one Pool per function instance.
 * Production: @neondatabase/serverless Pool (WebSocket, supports transactions).
 * Tests: set NK_USE_PG=1 to use the plain `pg` driver against local Postgres.
 */
'use strict';
let pool = null;

function get_pool() {
  if (pool) return pool;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  if (process.env.NK_USE_PG) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: url, max: 10 });
  } else {
    const { Pool, neonConfig } = require('@neondatabase/serverless');
    if (typeof WebSocket !== 'undefined') neonConfig.webSocketConstructor = WebSocket; // Node 22 global
    else neonConfig.webSocketConstructor = require('ws');
    pool = new Pool({ connectionString: url, max: 5 });
  }
  return pool;
}

module.exports = { get_pool };
