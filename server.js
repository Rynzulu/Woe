// server.ts
import crypto6 from "crypto";
import express from "express";
import fs5 from "fs";
import path6 from "path";
import { fileURLToPath as fileURLToPath2 } from "url";
import dotenv from "dotenv";
import multer from "multer";
import { GoogleGenAI } from "@google/genai";

// server/appDb.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path2 from "node:path";
import mysql from "mysql2/promise";

// server/appRoot.ts
import path from "node:path";
import { fileURLToPath } from "node:url";
var moduleDir = path.dirname(fileURLToPath(import.meta.url));
var APP_ROOT = path.basename(moduleDir) === "server" ? path.resolve(moduleDir, "..") : moduleDir;

// server/appDb.ts
var INITIAL_ADMIN_EMAIL = "rynzulu@gmail.com";
var SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1e3;
var LOCAL_STORE_PATH = path2.resolve(APP_ROOT, "data", "app-store.json");
function emptyLocalStore() {
  return {
    version: 1,
    users: {},
    sessions: {},
    schools: {},
    schoolMembers: {},
    planningRecords: {},
    notifications: {},
    workLogs: {},
    curriculumMirror: {},
    packages: {},
    billingConfig: {},
    subscriptions: {},
    payments: {},
    usageLogs: {}
  };
}
function sanitizeId(input, fallbackPrefix = "id") {
  const cleaned = String(input || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96);
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPassword(password, stored) {
  const parts = String(stored || "").split(":");
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexHash, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
function hashToken(rawToken) {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}
function toIso(value) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value) return value;
  return (/* @__PURE__ */ new Date()).toISOString();
}
function parseJsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return {};
    }
  }
  return {};
}
function isUserSuspended(row) {
  return row.profileJson?.accountStatus === "suspended";
}
function toSafeUser(row) {
  const p = row.profileJson || {};
  return {
    uid: row.uid,
    email: row.email,
    emailVerified: true,
    displayName: row.teacherName,
    teacherName: row.teacherName,
    role: row.role,
    schoolId: row.schoolId,
    schoolName: row.schoolName,
    tsNumber: String(p.tsNumber || ""),
    employeeNumber: String(p.employeeNumber || ""),
    jobTitle: String(p.jobTitle || "Class Teacher"),
    district: String(p.district || "Lusaka"),
    province: String(p.province || "Lusaka"),
    department: String(p.department || "Primary / Secondary"),
    defaultBoys: Math.max(0, Math.min(500, Math.round(Number(p.defaultBoys) || 24))),
    defaultGirls: Math.max(0, Math.min(500, Math.round(Number(p.defaultGirls) || 26))),
    academicYear: String(p.academicYear || (/* @__PURE__ */ new Date()).getUTCFullYear()),
    currentTerm: String(p.currentTerm || "Term 1"),
    ...typeof p.schoolLogoDataUrl === "string" ? { schoolLogoDataUrl: p.schoolLogoDataUrl } : {},
    showSchoolLogo: Boolean(p.showSchoolLogo),
    accountStatus: isUserSuspended(row) ? "suspended" : "active",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}
var AppDatabase = class {
  constructor() {
    this.pool = null;
    this.mode = "local_json";
    this.ready = false;
    this.initPromise = null;
    this.initError = null;
    this.initErrorCode = null;
    this.localCache = null;
  }
  getMode() {
    return this.mode;
  }
  isReady() {
    return this.ready;
  }
  getInitError() {
    return this.initError;
  }
  getInitErrorCode() {
    return this.initErrorCode;
  }
  isMysqlConfigured() {
    return Boolean(
      (process.env.DB_HOST || "").trim() && (process.env.DB_NAME || "").trim() && (process.env.DB_USER || "").trim()
    );
  }
  async init() {
    if (this.ready) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      if (this.isMysqlConfigured()) {
        try {
          const rawPort = (process.env.DB_PORT || "").trim();
          const parsedPort = rawPort ? Number(rawPort) : 3306;
          const safePort = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 3306;
          if (rawPort && safePort !== parsedPort) {
            console.warn(
              `Invalid DB_PORT (${rawPort}); expected 1-65535. Using default MySQL port 3306.`
            );
          }
          const safeHost = (process.env.DB_HOST || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
          this.pool = mysql.createPool({
            host: safeHost,
            port: safePort,
            database: (process.env.DB_NAME || "").trim(),
            user: (process.env.DB_USER || "").trim(),
            password: process.env.DB_PASSWORD || "",
            waitForConnections: true,
            connectionLimit: 10,
            queueLimit: 0,
            connectTimeout: 8e3,
            enableKeepAlive: true,
            charset: "utf8mb4"
          });
          await this.pool.query("SELECT 1");
          await this.ensureMysqlSchema();
          this.mode = "mysql";
          this.ready = true;
          this.initError = null;
          this.initErrorCode = null;
          console.log("Luta Plan database connected: MySQL");
          return;
        } catch (err) {
          const failedPool = this.pool;
          this.pool = null;
          if (failedPool) {
            failedPool.end().catch(() => {
            });
          }
          this.initError = err instanceof Error ? err.message : String(err);
          const rawCode = err && typeof err === "object" && "code" in err ? String(err.code || "") : "";
          this.initErrorCode = /^[A-Z0-9_]{2,48}$/.test(rawCode) ? rawCode : "MYSQL_INIT_ERROR";
          console.error("MySQL connection failed; falling back to local JSON store:", this.initError);
        }
      }
      this.mode = "local_json";
      this.ensureLocalStore();
      this.ready = true;
      console.log("Luta Plan database mode: local JSON store (set DB_HOST, DB_NAME, DB_USER, DB_PASSWORD for MySQL)");
    })();
    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }
  ensureLocalStore() {
    if (this.localCache) return this.localCache;
    try {
      fs.mkdirSync(path2.dirname(LOCAL_STORE_PATH), { recursive: true });
    } catch (err) {
      console.warn("Warning: could not create data directory for app-store.json:", err);
    }
    if (fs.existsSync(LOCAL_STORE_PATH)) {
      try {
        const raw = JSON.parse(fs.readFileSync(LOCAL_STORE_PATH, "utf8"));
        const base = emptyLocalStore();
        const obj = (val, fallback) => val && typeof val === "object" && !Array.isArray(val) ? val : fallback;
        this.localCache = {
          version: typeof raw?.version === "number" ? raw.version : 1,
          users: obj(raw?.users, base.users),
          sessions: obj(raw?.sessions, base.sessions),
          schools: obj(raw?.schools, base.schools),
          schoolMembers: obj(raw?.schoolMembers, base.schoolMembers),
          planningRecords: obj(raw?.planningRecords, base.planningRecords),
          notifications: obj(raw?.notifications, base.notifications),
          workLogs: obj(raw?.workLogs, base.workLogs),
          curriculumMirror: obj(raw?.curriculumMirror, base.curriculumMirror),
          packages: obj(raw?.packages, base.packages),
          billingConfig: obj(raw?.billingConfig, base.billingConfig),
          subscriptions: obj(raw?.subscriptions, base.subscriptions),
          payments: obj(raw?.payments, base.payments),
          usageLogs: obj(raw?.usageLogs, base.usageLogs)
        };
        return this.localCache;
      } catch {
      }
    }
    this.localCache = emptyLocalStore();
    this.persistLocalStore();
    return this.localCache;
  }
  persistLocalStore() {
    if (!this.localCache) return;
    try {
      fs.mkdirSync(path2.dirname(LOCAL_STORE_PATH), { recursive: true });
      const tmpPath = `${LOCAL_STORE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.localCache, null, 2), "utf8");
      fs.renameSync(tmpPath, LOCAL_STORE_PATH);
    } catch (err) {
      console.error("Warning: could not persist data/app-store.json:", err);
    }
  }
  async ensureMysqlSchema() {
    if (!this.pool) return;
    const statements = [
      `CREATE TABLE IF NOT EXISTS users (
        uid VARCHAR(96) PRIMARY KEY,
        email VARCHAR(200) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        teacher_name VARCHAR(150) NOT NULL,
        role VARCHAR(20) NOT NULL DEFAULT 'teacher',
        school_id VARCHAR(96) NOT NULL,
        school_name VARCHAR(200) NOT NULL,
        profile_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS sessions (
        token_hash CHAR(64) PRIMARY KEY,
        uid VARCHAR(96) NOT NULL,
        expires_at VARCHAR(40) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        INDEX idx_sessions_uid (uid)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS schools (
        id VARCHAR(96) PRIMARY KEY,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS school_members (
        school_id VARCHAR(96) NOT NULL,
        uid VARCHAR(96) NOT NULL,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (school_id, uid)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS planning_records (
        id VARCHAR(128) PRIMARY KEY,
        owner_id VARCHAR(96) NOT NULL,
        school_id VARCHAR(96) NOT NULL,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        INDEX idx_planning_owner (owner_id),
        INDEX idx_planning_school (school_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS notifications (
        id VARCHAR(128) PRIMARY KEY,
        owner_id VARCHAR(96) NOT NULL,
        school_id VARCHAR(96) NOT NULL,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        INDEX idx_notifications_owner (owner_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS work_logs (
        id VARCHAR(128) PRIMARY KEY,
        owner_id VARCHAR(96) NOT NULL,
        school_id VARCHAR(96) NOT NULL,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        INDEX idx_work_logs_owner (owner_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS curriculum_mirror (
        id VARCHAR(128) PRIMARY KEY,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS packages (
        id VARCHAR(128) PRIMARY KEY,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS billing_config (
        id VARCHAR(64) PRIMARY KEY,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS subscriptions (
        id VARCHAR(96) PRIMARY KEY,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS payments (
        id VARCHAR(128) PRIMARY KEY,
        user_id VARCHAR(96) NOT NULL,
        school_id VARCHAR(96) NOT NULL,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        INDEX idx_payments_user (user_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS usage_logs (
        id VARCHAR(128) PRIMARY KEY,
        user_id VARCHAR(96) NOT NULL,
        period_key VARCHAR(16) NOT NULL,
        data_json LONGTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        INDEX idx_usage_user_period (user_id, period_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS syllabus_db_snapshots (
        id VARCHAR(32) PRIMARY KEY,
        version INT NOT NULL,
        data_json LONGTEXT NOT NULL,
        updated_at VARCHAR(40) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    ];
    for (const sql of statements) {
      await this.pool.query(sql);
    }
  }
  // ==================== USERS & AUTH ====================
  async countUsers() {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.query("SELECT COUNT(*) AS cnt FROM users");
      return Number(rows[0]?.cnt || 0);
    }
    return Object.keys(this.ensureLocalStore().users).length;
  }
  async findUserByEmail(email) {
    await this.init();
    const norm = String(email || "").trim().toLowerCase();
    if (!norm) return null;
    if (this.pool) {
      const [rows] = await this.pool.execute(
        "SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1",
        [norm]
      );
      if (!rows.length) return null;
      return this.mapMysqlUser(rows[0]);
    }
    const store = this.ensureLocalStore();
    return Object.values(store.users).find((u) => u.email.toLowerCase() === norm) || null;
  }
  async findUserByUid(uid) {
    await this.init();
    if (!uid) return null;
    if (this.pool) {
      const [rows] = await this.pool.execute(
        "SELECT * FROM users WHERE uid = ? LIMIT 1",
        [uid]
      );
      if (!rows.length) return null;
      return this.mapMysqlUser(rows[0]);
    }
    return this.ensureLocalStore().users[uid] || null;
  }
  async listUsers() {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.query(
        "SELECT uid, email, password_hash, teacher_name, role, school_id, school_name, profile_json, created_at, updated_at FROM users ORDER BY created_at DESC LIMIT 5000"
      );
      return rows.map((r) => this.mapMysqlUser(r));
    }
    return Object.values(this.ensureLocalStore().users).sort(
      (a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
    );
  }
  mapMysqlUser(r) {
    const role = r.role === "admin" ? "admin" : "teacher";
    return {
      uid: String(r.uid || ""),
      email: String(r.email || ""),
      passwordHash: String(r.password_hash || ""),
      teacherName: String(r.teacher_name || (role === "admin" ? "Platform Administrator" : "Educator")),
      role,
      schoolId: role === "admin" ? "" : String(r.school_id || "default-school"),
      schoolName: role === "admin" ? "" : String(r.school_name || ""),
      profileJson: parseJsonObject(r.profile_json),
      createdAt: toIso(r.created_at),
      updatedAt: toIso(r.updated_at)
    };
  }
  async createUser(params) {
    await this.init();
    const normEmail = params.email.trim().toLowerCase().slice(0, 200);
    const existingCount = await this.countUsers();
    const role = params.forceRole ?? (existingCount === 0 || normEmail === INITIAL_ADMIN_EMAIL.toLowerCase() ? "admin" : "teacher");
    const uid = `usr-${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const isAdmin = role === "admin";
    const schoolName = isAdmin ? "" : (params.schoolName || "Zambia Basic School").trim().slice(0, 200);
    const schoolId = isAdmin ? "" : sanitizeId(schoolName, "school");
    const teacherName = (params.teacherName || (isAdmin ? "Platform Administrator" : "Educator")).trim().slice(0, 150);
    const passwordHash = hashPassword(params.password);
    const profileJson = {
      tsNumber: "",
      employeeNumber: "",
      jobTitle: isAdmin ? "Platform Administrator" : "Class Teacher",
      district: isAdmin ? "" : "Lusaka",
      province: isAdmin ? "" : "Lusaka",
      department: isAdmin ? "Platform Management" : "General Education",
      defaultBoys: 24,
      defaultGirls: 26,
      academicYear: String((/* @__PURE__ */ new Date()).getUTCFullYear()),
      currentTerm: "Term 1",
      showSchoolLogo: false,
      ...params.profileJson || {}
    };
    const row = {
      uid,
      email: normEmail,
      passwordHash,
      teacherName,
      role,
      schoolId,
      schoolName,
      profileJson,
      createdAt: now,
      updatedAt: now
    };
    if (this.pool) {
      await this.pool.execute(
        `INSERT INTO users (uid, email, password_hash, teacher_name, role, school_id, school_name, profile_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.uid,
          row.email,
          row.passwordHash,
          row.teacherName,
          row.role,
          row.schoolId,
          row.schoolName,
          JSON.stringify(row.profileJson),
          row.createdAt,
          row.updatedAt
        ]
      );
    } else {
      const store = this.ensureLocalStore();
      store.users[row.uid] = row;
      this.persistLocalStore();
    }
    if (!isAdmin && schoolId) {
      const existingSchool = await this.getSchool(schoolId);
      if (!existingSchool) {
        await this.upsertSchool(schoolId, {
          id: schoolId,
          name: schoolName,
          district: String(profileJson.district || "Lusaka"),
          province: String(profileJson.province || "Lusaka"),
          ownerId: uid
        });
      }
      await this.upsertSchoolMember(schoolId, uid, {
        uid,
        schoolId,
        displayName: teacherName,
        email: normEmail,
        role,
        status: "active"
      });
    }
    return row;
  }
  async updateUserProfile(uid, patch) {
    await this.init();
    const existing = await this.findUserByUid(uid);
    if (!existing) return null;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const role = patch.role ?? existing.role;
    const isAdmin = role === "admin";
    const nextRawSchoolName = (patch.schoolName ?? existing.schoolName).trim().slice(0, 200);
    const schoolName = isAdmin ? "" : nextRawSchoolName;
    const schoolId = isAdmin ? "" : !schoolName && patch.allowEmptySchool ? "" : patch.schoolIdOverride ? sanitizeId(patch.schoolIdOverride, "school") : sanitizeId(schoolName, "school");
    const teacherName = (patch.teacherName ?? existing.teacherName).trim().slice(0, 150);
    const profileJson = { ...existing.profileJson, ...patch.profileJson || {} };
    const updated = {
      ...existing,
      teacherName,
      schoolId,
      schoolName,
      role,
      profileJson,
      updatedAt: now
    };
    if (this.pool) {
      await this.pool.execute(
        `UPDATE users
         SET teacher_name = ?, role = ?, school_id = ?, school_name = ?, profile_json = ?, updated_at = ?
         WHERE uid = ?`,
        [
          updated.teacherName,
          updated.role,
          updated.schoolId,
          updated.schoolName,
          JSON.stringify(updated.profileJson),
          updated.updatedAt,
          uid
        ]
      );
    } else {
      const store = this.ensureLocalStore();
      store.users[uid] = updated;
      this.persistLocalStore();
    }
    if (existing.schoolId && existing.schoolId !== schoolId) {
      await this.removeSchoolMember(existing.schoolId, uid);
    }
    if (!isAdmin && schoolId) {
      if (schoolId !== existing.schoolId) {
        const existingSchool = await this.getSchool(schoolId);
        if (!existingSchool) {
          await this.upsertSchool(schoolId, {
            id: schoolId,
            name: schoolName,
            district: String(profileJson.district || "Lusaka"),
            province: String(profileJson.province || "Lusaka"),
            status: "active",
            ownerId: uid
          });
        }
      }
      await this.upsertSchoolMember(schoolId, uid, {
        uid,
        schoolId,
        displayName: teacherName,
        email: updated.email,
        role,
        status: profileJson.accountStatus === "suspended" ? "inactive" : "active"
      });
    }
    return updated;
  }
  async createSession(uid) {
    await this.init();
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);
    const now = /* @__PURE__ */ new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
    const createdAt = now.toISOString();
    if (this.pool) {
      await this.pool.execute(
        "INSERT INTO sessions (token_hash, uid, expires_at, created_at) VALUES (?, ?, ?, ?)",
        [tokenHash, uid, expiresAt, createdAt]
      );
    } else {
      const store = this.ensureLocalStore();
      store.sessions[tokenHash] = { uid, expiresAt, createdAt };
      this.persistLocalStore();
    }
    return rawToken;
  }
  async validateSession(rawToken) {
    await this.init();
    if (!rawToken || rawToken.length < 16) return null;
    const tokenHash = hashToken(rawToken);
    const nowMs = Date.now();
    let session = null;
    if (this.pool) {
      const [rows] = await this.pool.execute(
        "SELECT uid, expires_at FROM sessions WHERE token_hash = ? LIMIT 1",
        [tokenHash]
      );
      if (rows.length) {
        session = { uid: String(rows[0].uid), expiresAt: String(rows[0].expires_at) };
      }
    } else {
      const s = this.ensureLocalStore().sessions[tokenHash];
      if (s) session = { uid: s.uid, expiresAt: s.expiresAt };
    }
    if (!session) return null;
    const expMs = Date.parse(session.expiresAt);
    if (Number.isNaN(expMs) || expMs <= nowMs) {
      await this.revokeSession(rawToken);
      return null;
    }
    const user = await this.findUserByUid(session.uid);
    if (!user) return null;
    if (isUserSuspended(user)) {
      await this.revokeSession(rawToken);
      return null;
    }
    if (user.role !== "admin" && user.schoolId) {
      const school = await this.getSchool(user.schoolId);
      if (school && school.data?.status === "suspended") {
        await this.revokeSession(rawToken);
        return null;
      }
    }
    return user;
  }
  async revokeSession(rawToken) {
    await this.init();
    if (!rawToken) return;
    const tokenHash = hashToken(rawToken);
    if (this.pool) {
      await this.pool.execute("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
    } else {
      const store = this.ensureLocalStore();
      delete store.sessions[tokenHash];
      this.persistLocalStore();
    }
  }
  async revokeAllUserSessions(uid) {
    await this.init();
    if (!uid) return;
    if (this.pool) {
      await this.pool.execute("DELETE FROM sessions WHERE uid = ?", [uid]);
    } else {
      const store = this.ensureLocalStore();
      for (const [key, sess] of Object.entries(store.sessions)) {
        if (sess.uid === uid) delete store.sessions[key];
      }
      this.persistLocalStore();
    }
  }
  async resetUserPassword(uid, newPassword) {
    await this.init();
    const existing = await this.findUserByUid(uid);
    if (!existing) return false;
    const passwordHash = hashPassword(newPassword);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (this.pool) {
      await this.pool.execute(
        "UPDATE users SET password_hash = ?, updated_at = ? WHERE uid = ?",
        [passwordHash, now, uid]
      );
    } else {
      const store = this.ensureLocalStore();
      if (store.users[uid]) {
        store.users[uid] = { ...store.users[uid], passwordHash, updatedAt: now };
        this.persistLocalStore();
      }
    }
    await this.revokeAllUserSessions(uid);
    return true;
  }
  async deleteUserAccount(uid) {
    await this.init();
    const existing = await this.findUserByUid(uid);
    if (!existing) return false;
    await this.revokeAllUserSessions(uid);
    if (this.pool) {
      await this.pool.execute("DELETE FROM school_members WHERE uid = ?", [uid]);
      await this.pool.execute("DELETE FROM subscriptions WHERE id = ?", [uid]);
      await this.pool.execute("DELETE FROM users WHERE uid = ?", [uid]);
    } else {
      const store = this.ensureLocalStore();
      for (const [key, member] of Object.entries(store.schoolMembers)) {
        if (member.id === uid || member.data?.uid === uid) {
          delete store.schoolMembers[key];
        }
      }
      delete store.subscriptions[uid];
      delete store.users[uid];
      this.persistLocalStore();
    }
    return true;
  }
  // ==================== SCHOOLS & MEMBERS ====================
  async listSchools() {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.query(
        "SELECT * FROM schools ORDER BY updated_at DESC LIMIT 1000"
      );
      return rows.map((r) => ({
        id: String(r.id),
        data: parseJsonObject(r.data_json),
        createdAt: toIso(r.created_at),
        updatedAt: toIso(r.updated_at)
      }));
    }
    return Object.values(this.ensureLocalStore().schools).sort(
      (a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
    );
  }
  async getSchool(id) {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.execute(
        "SELECT * FROM schools WHERE id = ? LIMIT 1",
        [id]
      );
      if (!rows.length) return null;
      return {
        id: String(rows[0].id),
        data: parseJsonObject(rows[0].data_json),
        createdAt: String(rows[0].created_at),
        updatedAt: String(rows[0].updated_at)
      };
    }
    return this.ensureLocalStore().schools[id] || null;
  }
  async upsertSchool(id, data) {
    await this.init();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (this.pool) {
      await this.pool.execute(
        `INSERT INTO schools (id, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE data_json = VALUES(data_json), updated_at = VALUES(updated_at)`,
        [id, JSON.stringify(data), now, now]
      );
    } else {
      const store = this.ensureLocalStore();
      const prev = store.schools[id];
      store.schools[id] = { id, data, createdAt: prev?.createdAt || now, updatedAt: now };
      this.persistLocalStore();
    }
  }
  async syncSchoolNameForUsers(schoolId, newName) {
    await this.init();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const safeName = newName.trim().slice(0, 200);
    if (this.pool) {
      const [result] = await this.pool.execute(
        "UPDATE users SET school_name = ?, updated_at = ? WHERE school_id = ?",
        [safeName, now, schoolId]
      );
      const affected = result.affectedRows;
      return typeof affected === "number" ? affected : 0;
    }
    const store = this.ensureLocalStore();
    let count = 0;
    for (const [uid, user] of Object.entries(store.users)) {
      if (user.schoolId === schoolId) {
        store.users[uid] = { ...user, schoolName: safeName, updatedAt: now };
        count++;
      }
    }
    if (count > 0) this.persistLocalStore();
    return count;
  }
  async deleteSchool(schoolId) {
    await this.init();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (this.pool) {
      await this.pool.execute("DELETE FROM school_members WHERE school_id = ?", [schoolId]);
      await this.pool.execute(
        "UPDATE users SET school_id = ?, school_name = ?, updated_at = ? WHERE school_id = ?",
        ["", "", now, schoolId]
      );
      const [res] = await this.pool.execute("DELETE FROM schools WHERE id = ?", [schoolId]);
      const affected = res.affectedRows;
      return (affected ?? 0) > 0;
    }
    const store = this.ensureLocalStore();
    const existed = Boolean(store.schools[schoolId]);
    delete store.schools[schoolId];
    for (const [key, m] of Object.entries(store.schoolMembers)) {
      if (m.schoolId === schoolId) delete store.schoolMembers[key];
    }
    for (const [uid, u] of Object.entries(store.users)) {
      if (u.schoolId === schoolId) {
        store.users[uid] = { ...u, schoolId: "", schoolName: "", updatedAt: now };
      }
    }
    this.persistLocalStore();
    return existed;
  }
  async listSchoolMembers(schoolId) {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.execute(
        "SELECT * FROM school_members WHERE school_id = ? LIMIT 100",
        [schoolId]
      );
      return rows.map((r) => ({
        id: String(r.uid),
        schoolId: String(r.school_id),
        data: parseJsonObject(r.data_json),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at)
      }));
    }
    const store = this.ensureLocalStore();
    return Object.values(store.schoolMembers).filter((m) => m.schoolId === schoolId);
  }
  async upsertSchoolMember(schoolId, uid, data) {
    await this.init();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (this.pool) {
      await this.pool.execute(
        `INSERT INTO school_members (school_id, uid, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE data_json = VALUES(data_json), updated_at = VALUES(updated_at)`,
        [schoolId, uid, JSON.stringify(data), now, now]
      );
    } else {
      const store = this.ensureLocalStore();
      const key = `${schoolId}::${uid}`;
      const prev = store.schoolMembers[key];
      store.schoolMembers[key] = {
        id: uid,
        schoolId,
        data,
        createdAt: prev?.createdAt || now,
        updatedAt: now
      };
      this.persistLocalStore();
    }
  }
  async removeSchoolMember(schoolId, uid) {
    await this.init();
    if (this.pool) {
      await this.pool.execute("DELETE FROM school_members WHERE school_id = ? AND uid = ?", [
        schoolId,
        uid
      ]);
    } else {
      const store = this.ensureLocalStore();
      const key = `${schoolId}::${uid}`;
      if (store.schoolMembers[key]) {
        delete store.schoolMembers[key];
        this.persistLocalStore();
      }
    }
  }
  // ==================== GENERIC OWNER-SCOPED COLLECTIONS ====================
  async listOwned(collection, ownerId, max = 200) {
    await this.init();
    const tableMap = {
      planningRecords: "planning_records",
      notifications: "notifications",
      workLogs: "work_logs"
    };
    const lim = Math.max(1, Math.min(500, Math.round(max)));
    if (this.pool) {
      const [rows] = await this.pool.execute(
        `SELECT * FROM ${tableMap[collection]} WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ${lim}`,
        [ownerId]
      );
      return rows.map((r) => ({
        id: String(r.id),
        ownerId: String(r.owner_id),
        schoolId: String(r.school_id),
        data: parseJsonObject(r.data_json),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at)
      }));
    }
    return Object.values(this.ensureLocalStore()[collection]).filter((d) => d.ownerId === ownerId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, lim);
  }
  async getOwned(collection, id) {
    await this.init();
    const tableMap = {
      planningRecords: "planning_records",
      notifications: "notifications",
      workLogs: "work_logs"
    };
    if (this.pool) {
      const [rows] = await this.pool.execute(
        `SELECT * FROM ${tableMap[collection]} WHERE id = ? LIMIT 1`,
        [id]
      );
      if (!rows.length) return null;
      const r = rows[0];
      return {
        id: String(r.id),
        ownerId: String(r.owner_id),
        schoolId: String(r.school_id),
        data: parseJsonObject(r.data_json),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at)
      };
    }
    return this.ensureLocalStore()[collection][id] || null;
  }
  async upsertOwned(collection, doc) {
    await this.init();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const tableMap = {
      planningRecords: "planning_records",
      notifications: "notifications",
      workLogs: "work_logs"
    };
    const prev = await this.getOwned(collection, doc.id);
    const createdAt = prev?.createdAt || now;
    if (this.pool) {
      await this.pool.execute(
        `INSERT INTO ${tableMap[collection]} (id, owner_id, school_id, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE data_json = VALUES(data_json), school_id = VALUES(school_id), updated_at = VALUES(updated_at)`,
        [doc.id, doc.ownerId, doc.schoolId, JSON.stringify(doc.data), createdAt, now]
      );
    } else {
      const store = this.ensureLocalStore();
      store[collection][doc.id] = {
        id: doc.id,
        ownerId: doc.ownerId,
        schoolId: doc.schoolId,
        data: doc.data,
        createdAt,
        updatedAt: now
      };
      this.persistLocalStore();
    }
    return { id: doc.id, ownerId: doc.ownerId, schoolId: doc.schoolId, data: doc.data, createdAt, updatedAt: now };
  }
  async deleteOwned(collection, id) {
    await this.init();
    const tableMap = {
      planningRecords: "planning_records",
      notifications: "notifications",
      workLogs: "work_logs"
    };
    if (this.pool) {
      await this.pool.execute(`DELETE FROM ${tableMap[collection]} WHERE id = ?`, [id]);
    } else {
      const store = this.ensureLocalStore();
      delete store[collection][id];
      this.persistLocalStore();
    }
  }
  // ==================== SIMPLE KEY/JSON COLLECTIONS ====================
  async listDocs(collection) {
    await this.init();
    const tableMap = {
      packages: "packages",
      billingConfig: "billing_config",
      subscriptions: "subscriptions",
      curriculumMirror: "curriculum_mirror"
    };
    if (this.pool) {
      const [rows] = await this.pool.query(
        `SELECT id, data_json, created_at, updated_at FROM ${tableMap[collection]} LIMIT 5000`
      );
      return rows.map((r) => ({
        id: String(r.id),
        data: parseJsonObject(r.data_json),
        createdAt: toIso(r.created_at),
        updatedAt: toIso(r.updated_at)
      }));
    }
    return Object.values(this.ensureLocalStore()[collection]);
  }
  async getDoc(collection, id) {
    await this.init();
    const tableMap = {
      packages: "packages",
      billingConfig: "billing_config",
      subscriptions: "subscriptions",
      curriculumMirror: "curriculum_mirror"
    };
    if (this.pool) {
      const [rows] = await this.pool.execute(
        `SELECT * FROM ${tableMap[collection]} WHERE id = ? LIMIT 1`,
        [id]
      );
      if (!rows.length) return null;
      return {
        id: String(rows[0].id),
        data: parseJsonObject(rows[0].data_json),
        createdAt: String(rows[0].created_at),
        updatedAt: String(rows[0].updated_at)
      };
    }
    return this.ensureLocalStore()[collection][id] || null;
  }
  async upsertDoc(collection, id, data) {
    await this.init();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const tableMap = {
      packages: "packages",
      billingConfig: "billing_config",
      subscriptions: "subscriptions",
      curriculumMirror: "curriculum_mirror"
    };
    const prev = await this.getDoc(collection, id);
    const createdAt = prev?.createdAt || now;
    if (this.pool) {
      await this.pool.execute(
        `INSERT INTO ${tableMap[collection]} (id, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE data_json = VALUES(data_json), updated_at = VALUES(updated_at)`,
        [id, JSON.stringify(data), createdAt, now]
      );
    } else {
      const store = this.ensureLocalStore();
      store[collection][id] = { id, data, createdAt, updatedAt: now };
      this.persistLocalStore();
    }
    return { id, data, createdAt, updatedAt: now };
  }
  async deleteDoc(collection, id) {
    await this.init();
    const tableMap = {
      packages: "packages",
      billingConfig: "billing_config",
      subscriptions: "subscriptions",
      curriculumMirror: "curriculum_mirror"
    };
    if (this.pool) {
      await this.pool.execute(`DELETE FROM ${tableMap[collection]} WHERE id = ?`, [id]);
    } else {
      const store = this.ensureLocalStore();
      delete store[collection][id];
      this.persistLocalStore();
    }
  }
  // ==================== PAYMENTS ====================
  async listPayments(filterUserId) {
    await this.init();
    if (this.pool) {
      const [rows] = filterUserId ? await this.pool.execute(
        "SELECT id, user_id, school_id, data_json, created_at, updated_at FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 500",
        [filterUserId]
      ) : await this.pool.query(
        "SELECT id, user_id, school_id, data_json, created_at, updated_at FROM payments ORDER BY created_at DESC LIMIT 1000"
      );
      return rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        schoolId: String(r.school_id),
        data: parseJsonObject(r.data_json),
        createdAt: toIso(r.created_at),
        updatedAt: toIso(r.updated_at)
      }));
    }
    const items = Object.values(this.ensureLocalStore().payments);
    return (filterUserId ? items.filter((p) => p.userId === filterUserId) : items).sort(
      (a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
    );
  }
  async getPayment(id) {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.execute(
        "SELECT * FROM payments WHERE id = ? LIMIT 1",
        [id]
      );
      if (!rows.length) return null;
      return {
        id: String(rows[0].id),
        userId: String(rows[0].user_id),
        schoolId: String(rows[0].school_id),
        data: parseJsonObject(rows[0].data_json),
        createdAt: String(rows[0].created_at),
        updatedAt: String(rows[0].updated_at)
      };
    }
    return this.ensureLocalStore().payments[id] || null;
  }
  async upsertPayment(doc) {
    await this.init();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const prev = await this.getPayment(doc.id);
    const createdAt = prev?.createdAt || now;
    if (this.pool) {
      await this.pool.execute(
        `INSERT INTO payments (id, user_id, school_id, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE data_json = VALUES(data_json), updated_at = VALUES(updated_at)`,
        [doc.id, doc.userId, doc.schoolId, JSON.stringify(doc.data), createdAt, now]
      );
    } else {
      const store = this.ensureLocalStore();
      store.payments[doc.id] = {
        id: doc.id,
        userId: doc.userId,
        schoolId: doc.schoolId,
        data: doc.data,
        createdAt,
        updatedAt: now
      };
      this.persistLocalStore();
    }
    return {
      id: doc.id,
      userId: doc.userId,
      schoolId: doc.schoolId,
      data: doc.data,
      createdAt,
      updatedAt: now
    };
  }
  // ==================== AI USAGE LOGS ====================
  async logUsage(params) {
    await this.init();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (this.pool) {
      await this.pool.execute(
        `INSERT INTO usage_logs (id, user_id, period_key, data_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [params.id, params.userId, params.periodKey, JSON.stringify(params.data), now, now]
      );
    } else {
      const store = this.ensureLocalStore();
      store.usageLogs[params.id] = {
        id: params.id,
        userId: params.userId,
        periodKey: params.periodKey,
        data: params.data,
        createdAt: now,
        updatedAt: now
      };
      this.persistLocalStore();
    }
  }
  async countUsage(userId, periodKey) {
    await this.init();
    if (this.pool) {
      const [rows] = await this.pool.execute(
        "SELECT COUNT(*) AS cnt FROM usage_logs WHERE user_id = ? AND period_key = ?",
        [userId, periodKey]
      );
      return Number(rows[0]?.cnt || 0);
    }
    return Object.values(this.ensureLocalStore().usageLogs).filter(
      (l) => l.userId === userId && l.periodKey === periodKey
    ).length;
  }
  // ==================== SYLLABUS DB SNAPSHOTS (REDEPLOY-SAFE) ====================
  async loadSyllabusDbSnapshot() {
    await this.init();
    if (!this.pool) return null;
    const [rows] = await this.pool.execute(
      "SELECT version, data_json FROM syllabus_db_snapshots WHERE id = ? LIMIT 1",
      ["primary"]
    );
    if (!rows.length || !rows[0]?.data_json) return null;
    return {
      version: Number(rows[0].version || 1),
      dataJson: String(rows[0].data_json)
    };
  }
  async saveSyllabusDbSnapshot(version, dataJson) {
    await this.init();
    if (!this.pool) return;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    await this.pool.execute(
      `INSERT INTO syllabus_db_snapshots (id, version, data_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE version = VALUES(version), data_json = VALUES(data_json), updated_at = VALUES(updated_at)`,
      ["primary", Math.max(1, Math.round(version || 1)), dataJson, now]
    );
  }
};
var appDb = new AppDatabase();

// server/appRoutes.ts
import crypto3 from "node:crypto";

// server/billingGate.ts
import crypto2 from "node:crypto";
import fs2 from "node:fs";
import path3 from "node:path";
var DATA_DIR = path3.resolve(APP_ROOT, "data");
var STORE_PATH = path3.join(DATA_DIR, "billing-gate.json");
function getPeriodKey(date = /* @__PURE__ */ new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}
function defaultStore() {
  return {
    requirePaidAccess: false,
    subscriptions: {},
    usage: {},
    webhookReceipts: []
  };
}
var cachedStore = null;
function loadStore() {
  if (cachedStore) return cachedStore;
  try {
    if (fs2.existsSync(STORE_PATH)) {
      const raw = fs2.readFileSync(STORE_PATH, "utf8");
      const parsed = JSON.parse(raw);
      cachedStore = {
        requirePaidAccess: Boolean(parsed.requirePaidAccess),
        subscriptions: parsed.subscriptions && typeof parsed.subscriptions === "object" ? parsed.subscriptions : {},
        usage: parsed.usage && typeof parsed.usage === "object" ? parsed.usage : {},
        webhookReceipts: Array.isArray(parsed.webhookReceipts) ? parsed.webhookReceipts.slice(-200) : []
      };
      return cachedStore;
    }
  } catch (err) {
    console.warn("Warning: Could not read data/billing-gate.json, starting fresh:", err);
  }
  cachedStore = defaultStore();
  return cachedStore;
}
function saveStore(store) {
  try {
    if (!fs2.existsSync(DATA_DIR)) {
      fs2.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmp = `${STORE_PATH}.tmp`;
    fs2.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
    fs2.renameSync(tmp, STORE_PATH);
  } catch (err) {
    console.warn("Warning: Could not persist data/billing-gate.json:", err);
  }
}
function getUserUsageCount(uid, periodKey = getPeriodKey()) {
  const store = loadStore();
  return Number(store.usage[`${uid}:${periodKey}`] || 0);
}
function recordUserUsage(uid) {
  const store = loadStore();
  const key = `${uid}:${getPeriodKey()}`;
  const next = Number(store.usage[key] || 0) + 1;
  store.usage[key] = next;
  saveStore(store);
  return next;
}
function setRequirePaidAccess(enabled) {
  const store = loadStore();
  store.requirePaidAccess = Boolean(enabled);
  saveStore(store);
  return store.requirePaidAccess;
}
function syncServerSubscription(snapshot) {
  const store = loadStore();
  store.subscriptions[snapshot.uid] = {
    uid: String(snapshot.uid).slice(0, 128),
    email: String(snapshot.email || "").slice(0, 200),
    packageId: String(snapshot.packageId).slice(0, 128),
    packageName: String(snapshot.packageName).slice(0, 100),
    status: snapshot.status,
    expiresAt: snapshot.expiresAt,
    monthlyAiQuota: Math.max(0, Math.min(1e5, Math.round(Number(snapshot.monthlyAiQuota) || 0))),
    unlimitedAi: Boolean(snapshot.unlimitedAi),
    allowedFrameworks: Array.isArray(snapshot.allowedFrameworks) ? snapshot.allowedFrameworks.filter((f) => f === "CBC" || f === "OBC") : ["CBC", "OBC"],
    allowedDocTypes: Array.isArray(snapshot.allowedDocTypes) ? snapshot.allowedDocTypes.slice(0, 12) : [],
    allowWordExport: Boolean(snapshot.allowWordExport),
    allowRecordsOfWork: Boolean(snapshot.allowRecordsOfWork),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  saveStore(store);
}
function removeServerSubscription(uid) {
  const store = loadStore();
  if (uid in store.subscriptions) {
    delete store.subscriptions[uid];
    saveStore(store);
  }
}
function checkUserEntitlement(params) {
  const store = loadStore();
  const usedThisMonth = getUserUsageCount(params.uid);
  const sub = store.subscriptions[params.uid] || null;
  if (params.isAdmin) {
    return {
      allowed: true,
      usedThisMonth,
      requirePaidAccess: store.requirePaidAccess,
      subscription: sub
    };
  }
  if (!store.requirePaidAccess) {
    return {
      allowed: true,
      usedThisMonth,
      requirePaidAccess: false,
      subscription: sub
    };
  }
  if (!sub) {
    return {
      allowed: false,
      statusCode: 402,
      code: "SUBSCRIPTION_REQUIRED",
      error: "An active subscription package is required to generate AI documents. Open Plans & Billing to pay via Mobile Money (MTN MoMo, Airtel Money, or Zamtel Kwacha) or contact your administrator.",
      usedThisMonth,
      requirePaidAccess: true,
      subscription: null
    };
  }
  if (sub.status === "suspended") {
    return {
      allowed: false,
      statusCode: 402,
      code: "SUBSCRIPTION_SUSPENDED",
      error: "Your subscription access is currently suspended. Please contact your administrator.",
      usedThisMonth,
      requirePaidAccess: true,
      subscription: sub
    };
  }
  const expiryMs = Date.parse(sub.expiresAt);
  if (sub.status === "expired" || Number.isNaN(expiryMs) || expiryMs <= Date.now()) {
    return {
      allowed: false,
      statusCode: 402,
      code: "SUBSCRIPTION_EXPIRED",
      error: `Your "${sub.packageName}" package has expired. Please renew via Mobile Money in Plans & Billing to restore AI document generation.`,
      usedThisMonth,
      requirePaidAccess: true,
      subscription: sub
    };
  }
  if (params.framework && sub.allowedFrameworks.length > 0 && !sub.allowedFrameworks.includes(params.framework)) {
    return {
      allowed: false,
      statusCode: 403,
      code: "FRAMEWORK_NOT_INCLUDED",
      error: `Your "${sub.packageName}" package does not include ${params.framework} planning. Please upgrade in Plans & Billing.`,
      usedThisMonth,
      requirePaidAccess: true,
      subscription: sub
    };
  }
  if (params.action === "generate" && params.docType && sub.allowedDocTypes.length > 0 && !sub.allowedDocTypes.includes(params.docType)) {
    return {
      allowed: false,
      statusCode: 403,
      code: "DOCTYPE_NOT_INCLUDED",
      error: `Your "${sub.packageName}" package does not include this document type. Please upgrade in Plans & Billing.`,
      usedThisMonth,
      requirePaidAccess: true,
      subscription: sub
    };
  }
  if (!sub.unlimitedAi && usedThisMonth >= sub.monthlyAiQuota) {
    return {
      allowed: false,
      statusCode: 429,
      code: "AI_QUOTA_EXCEEDED",
      error: `You have reached your monthly AI generation limit (${sub.monthlyAiQuota} documents) for "${sub.packageName}". Please upgrade in Plans & Billing or wait until next month.`,
      usedThisMonth,
      requirePaidAccess: true,
      subscription: sub
    };
  }
  return {
    allowed: true,
    usedThisMonth,
    requirePaidAccess: true,
    subscription: sub
  };
}
function getBillingGateSummary() {
  const store = loadStore();
  const periodKey = getPeriodKey();
  const totalAiThisMonth = Object.entries(store.usage).filter(([k]) => k.endsWith(`:${periodKey}`)).reduce((sum, [, count]) => sum + Number(count || 0), 0);
  const webhookSecret = (process.env.MOMO_WEBHOOK_SECRET || "").trim();
  return {
    requirePaidAccess: store.requirePaidAccess,
    syncedSubscriptions: Object.keys(store.subscriptions).length,
    totalAiThisMonth,
    periodKey,
    webhookConfigured: webhookSecret.length >= 16,
    gatewayProvider: (process.env.MOMO_PROVIDER || "").trim() || "manual_verification",
    recentWebhookReceipts: store.webhookReceipts.slice(-20).reverse()
  };
}
function verifyWebhookSignature(rawBody, signatureHeader) {
  const secret = (process.env.MOMO_WEBHOOK_SECRET || "").trim();
  if (secret.length < 16 || !signatureHeader) return false;
  const expected = crypto2.createHmac("sha256", secret).update(rawBody).digest("hex");
  const provided = signatureHeader.replace(/^sha256=/i, "").trim();
  const bufA = Buffer.from(expected, "utf8");
  const bufB = Buffer.from(provided, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto2.timingSafeEqual(bufA, bufB);
}
function recordWebhookReceipt(entry) {
  const store = loadStore();
  store.webhookReceipts.push({
    reference: String(entry.reference || "").slice(0, 80),
    provider: String(entry.provider || "").slice(0, 40),
    amountZmw: Math.max(0, Math.round(Number(entry.amountZmw) || 0)),
    status: String(entry.status || "received").slice(0, 40),
    receivedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  if (store.webhookReceipts.length > 200) {
    store.webhookReceipts = store.webhookReceipts.slice(-200);
  }
  saveStore(store);
}

// src/utils/documentSettings.ts
var DEFAULT_DOCUMENT_ORIENTATIONS = {
  lesson_plan: "portrait",
  lesson_notes: "portrait",
  activity_sheet: "portrait",
  assessment: "portrait",
  sba: "portrait",
  content_map: "portrait",
  teaching_resources: "portrait",
  scheme: "landscape",
  weekly_forecast: "landscape",
  individual_work_plan: "landscape",
  analysis_grid: "landscape",
  records_of_work: "landscape"
};
function isValidOrientation(value) {
  return value === "portrait" || value === "landscape";
}
function normalizeOrientationSettings(raw) {
  const next = { ...DEFAULT_DOCUMENT_ORIENTATIONS };
  if (!raw || typeof raw !== "object") return next;
  const source = raw.defaults && typeof raw.defaults === "object" && !Array.isArray(raw.defaults) ? raw.defaults : raw;
  for (const key of Object.keys(DEFAULT_DOCUMENT_ORIENTATIONS)) {
    const val = source[key];
    if (isValidOrientation(val)) {
      next[key] = val;
    }
  }
  return next;
}

// server/appRoutes.ts
var SESSION_COOKIE_NAME = "ryn_session";
var SESSION_MAX_AGE_SEC = 14 * 24 * 60 * 60;
function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}
function extractSessionToken(req) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const t = authHeader.slice(7).trim();
    if (t) return { token: t, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}
function verifyCsrfIfCookie(req, viaCookie) {
  if (!viaCookie) return true;
  if (["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) return true;
  const customHeader = req.headers["x-requested-with"];
  if (customHeader === "Luta-Plan" || customHeader === "rYN-Plan") return true;
  const origin = req.headers.origin;
  const host = (req.headers["x-forwarded-host"] || req.headers.host || "").toString().split(",")[0].trim();
  if (typeof origin === "string" && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}
function isHttpsRequest(req) {
  if (!req) return process.env.NODE_ENV === "production";
  if (req.secure) return true;
  const xfProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  if (xfProto === "https") return true;
  const origin = String(req.headers.origin || "").toLowerCase();
  if (origin.startsWith("https://")) return true;
  const host = String(req.headers.host || "").toLowerCase();
  if (host.startsWith("localhost") || host.startsWith("127.0.0.1")) return false;
  return process.env.NODE_ENV === "production";
}
function cookieFlagsForRequest(req) {
  return isHttpsRequest(req) ? "Path=/; HttpOnly; Secure; SameSite=None; Partitioned" : "Path=/; HttpOnly; SameSite=Lax";
}
function setSessionCookie(res, token, req) {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${cookieFlagsForRequest(req)}; Max-Age=${SESSION_MAX_AGE_SEC}`
  );
}
function clearSessionCookie(res, req) {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=; ${cookieFlagsForRequest(req)}; Max-Age=0`
  );
}
function makeId(prefix) {
  return sanitizeId(`${prefix}-${Date.now()}-${crypto3.randomBytes(4).toString("hex")}`, prefix);
}
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
function currentPeriodKey(date = /* @__PURE__ */ new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch((err) => {
      console.error(`API error [${req.method} ${req.originalUrl}]:`, err);
      if (!res.headersSent) {
        const msg = err instanceof Error && err.message ? err.message : "Internal server error.";
        res.status(500).json({ error: msg });
      }
    });
  };
}
async function requireUser(req, res, next) {
  try {
    const { token, viaCookie } = extractSessionToken(req);
    if (!token) {
      res.status(401).json({ error: "Please sign in to continue." });
      return;
    }
    if (!verifyCsrfIfCookie(req, viaCookie)) {
      res.status(403).json({ error: "Invalid request origin." });
      return;
    }
    const user = await appDb.validateSession(token);
    if (!user) {
      res.status(401).json({ error: "Session expired. Please sign in again." });
      return;
    }
    req.appUser = user;
    req.sessionToken = token;
    next();
  } catch (err) {
    console.error(`Auth middleware error [${req.method} ${req.originalUrl}]:`, err);
    if (!res.headersSent) {
      res.status(500).json({ error: "Unable to verify your session right now." });
    }
  }
}
async function requireAdmin(req, res, next) {
  await requireUser(req, res, () => {
    if (!req.appUser || req.appUser.role !== "admin") {
      res.status(403).json({ error: "Administrator access required." });
      return;
    }
    next();
  });
}
function toSubSnapshot(id, data) {
  const safe = data && typeof data === "object" ? data : {};
  return {
    uid: id,
    email: String(safe.email || ""),
    packageId: String(safe.packageId || ""),
    packageName: String(safe.packageName || "Plan"),
    status: ["active", "trial", "expired", "suspended"].includes(String(safe.status)) ? safe.status : "expired",
    expiresAt: String(safe.expiresAt || (/* @__PURE__ */ new Date()).toISOString()),
    monthlyAiQuota: Math.max(0, Math.round(Number(safe.monthlyAiQuota) || 0)),
    unlimitedAi: Boolean(safe.unlimitedAi),
    allowedFrameworks: Array.isArray(safe.allowedFrameworks) ? safe.allowedFrameworks : ["CBC", "OBC"],
    allowedDocTypes: Array.isArray(safe.allowedDocTypes) ? safe.allowedDocTypes : ["lesson_plan"],
    allowWordExport: Boolean(safe.allowWordExport),
    allowRecordsOfWork: Boolean(safe.allowRecordsOfWork),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function safeSyncServerSubscription(id, data) {
  try {
    syncServerSubscription(toSubSnapshot(id, data));
  } catch (err) {
    console.warn("Warning: failed to mirror subscription to billing-gate:", err);
  }
}
function buildSubscriptionPayload(params) {
  const { uid, body, user, pkgData, adminEmail } = params;
  const now = /* @__PURE__ */ new Date();
  const statusRaw = String(body.status || "active");
  const status = ["active", "trial", "expired", "suspended"].includes(statusRaw) ? statusRaw : "active";
  const sourceRaw = String(body.source || (status === "trial" ? "trial" : "admin_grant"));
  const source = ["mobile_money", "admin_grant", "trial"].includes(sourceRaw) ? sourceRaw : "admin_grant";
  const cycleDays = Math.max(
    1,
    Math.min(3650, Math.round(Number(body.durationDays ?? pkgData?.billingCycleDays) || 30))
  );
  const rawExpires = typeof body.expiresAt === "string" ? Date.parse(body.expiresAt) : NaN;
  const expiresAt = Number.isNaN(rawExpires) ? new Date(now.getTime() + cycleDays * 864e5).toISOString() : new Date(rawExpires).toISOString();
  const rawStarts = typeof body.startsAt === "string" ? Date.parse(body.startsAt) : NaN;
  const startsAt = Number.isNaN(rawStarts) ? now.toISOString() : new Date(rawStarts).toISOString();
  const planType = body.planType === "school" || pkgData?.planType === "school" ? "school" : "individual";
  const maxTeachers = planType === "school" ? Math.max(1, Math.min(5e3, Math.round(Number(body.maxTeachers ?? pkgData?.maxTeachers) || 10))) : 1;
  const allowedFrameworks = Array.isArray(body.allowedFrameworks) && body.allowedFrameworks.length > 0 ? body.allowedFrameworks.filter((f) => f === "CBC" || f === "OBC") : Array.isArray(pkgData?.allowedFrameworks) && pkgData.allowedFrameworks.length > 0 ? pkgData.allowedFrameworks.filter((f) => f === "CBC" || f === "OBC") : ["CBC", "OBC"];
  const allowedDocTypes = Array.isArray(body.allowedDocTypes) && body.allowedDocTypes.length > 0 ? body.allowedDocTypes.map((d) => String(d)).slice(0, 20) : Array.isArray(pkgData?.allowedDocTypes) && pkgData.allowedDocTypes.length > 0 ? pkgData.allowedDocTypes.map((d) => String(d)).slice(0, 20) : [
    "lesson_plan",
    "lesson_notes",
    "scheme",
    "weekly_forecast",
    "assessment",
    "activity_sheet",
    "records_of_work",
    "content_map",
    "analysis_grid",
    "sba",
    "individual_work_plan",
    "teaching_resources"
  ];
  const payload = {
    uid,
    email: String(body.email || user?.email || "").slice(0, 200),
    displayName: String(body.displayName || user?.teacherName || "Educator").slice(0, 150),
    schoolId: sanitizeId(String(body.schoolId || user?.schoolId || user?.schoolName || "default-school"), "default-school"),
    schoolName: String(body.schoolName || user?.schoolName || "").slice(0, 200),
    packageId: String(body.packageId || pkgData?.id || "custom-plan").slice(0, 128),
    packageName: String(body.packageName || pkgData?.name || "Custom Plan").slice(0, 150),
    planType,
    maxTeachers,
    status,
    source,
    startsAt,
    expiresAt,
    monthlyAiQuota: Math.max(
      0,
      Math.min(1e5, Math.round(Number(body.monthlyAiQuota ?? pkgData?.monthlyAiQuota) || 0))
    ),
    unlimitedAi: Boolean(body.unlimitedAi ?? pkgData?.unlimitedAi),
    allowedFrameworks: allowedFrameworks.length > 0 ? allowedFrameworks : ["CBC", "OBC"],
    allowedDocTypes,
    allowWordExport: Boolean(body.allowWordExport ?? pkgData?.allowWordExport ?? true),
    allowRecordsOfWork: Boolean(body.allowRecordsOfWork ?? pkgData?.allowRecordsOfWork ?? true),
    grantedBy: String(body.grantedBy || adminEmail).slice(0, 200)
  };
  if (typeof body.lastPaymentId === "string" && body.lastPaymentId.trim()) {
    payload.lastPaymentId = body.lastPaymentId.trim().slice(0, 128);
  }
  if (typeof body.notes === "string" && body.notes.trim()) {
    payload.notes = body.notes.trim().slice(0, 500);
  }
  return payload;
}
function registerAppRoutes(app) {
  app.get("/api/auth/me", async (req, res) => {
    try {
      const userCount = await appDb.countUsers();
      const { token } = extractSessionToken(req);
      const user = token ? await appDb.validateSession(token) : null;
      res.json({
        user: user ? toSafeUser(user) : null,
        token: user ? token : null,
        needsAdminSetup: userCount === 0,
        initialAdminEmail: INITIAL_ADMIN_EMAIL,
        dbMode: appDb.getMode()
      });
    } catch {
      res.status(500).json({ error: "Unable to check session status." });
    }
  });
  app.post("/api/auth/register", async (req, res) => {
    try {
      const body = req.body ?? {};
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const teacherName = String(body.teacherName || body.name || "").trim();
      const rawSchoolName = String(body.schoolName || "").trim();
      if (!isValidEmail(email)) {
        res.status(400).json({ error: "Enter a valid email address." });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: "Password must be at least 8 characters." });
        return;
      }
      if (teacherName.length < 2) {
        res.status(400).json({ error: "Enter your full name." });
        return;
      }
      const existing = await appDb.findUserByEmail(email);
      if (existing) {
        res.status(409).json({ error: "An account with this email already exists. Please sign in." });
        return;
      }
      const userCount = await appDb.countUsers();
      const role = userCount === 0 ? "admin" : "teacher";
      const schoolName = role === "admin" ? "" : rawSchoolName || "Zambia Basic School";
      const user = await appDb.createUser({
        email,
        password,
        teacherName,
        schoolName,
        forceRole: role
      });
      const token = await appDb.createSession(user.uid);
      setSessionCookie(res, token, req);
      res.status(201).json({
        user: toSafeUser(user),
        token,
        dbMode: appDb.getMode()
      });
    } catch (err) {
      console.error("Register error:", err);
      res.status(500).json({ error: "Unable to create account right now." });
    }
  });
  app.post("/api/auth/login", async (req, res) => {
    try {
      const body = req.body ?? {};
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password) {
        res.status(400).json({ error: "Enter both your email and password." });
        return;
      }
      const user = await appDb.findUserByEmail(email);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: "Incorrect email or password." });
        return;
      }
      if (isUserSuspended(user)) {
        res.status(403).json({
          error: "This account has been suspended by the administrator. Please contact support to restore access."
        });
        return;
      }
      if (user.role !== "admin" && user.schoolId) {
        const school = await appDb.getSchool(user.schoolId);
        if (school && school.data?.status === "suspended") {
          res.status(403).json({
            error: `Access for ${String(school.data.name || user.schoolName || "your school")} is currently suspended by the administrator. Please contact support.`
          });
          return;
        }
      }
      const token = await appDb.createSession(user.uid);
      setSessionCookie(res, token, req);
      res.json({
        user: toSafeUser(user),
        token,
        dbMode: appDb.getMode()
      });
    } catch (err) {
      console.error("Login error:", err);
      res.status(500).json({ error: "Unable to sign in right now." });
    }
  });
  app.post("/api/auth/logout", async (req, res) => {
    try {
      const { token } = extractSessionToken(req);
      if (token) await appDb.revokeSession(token);
      clearSessionCookie(res, req);
      res.json({ ok: true });
    } catch {
      clearSessionCookie(res, req);
      res.json({ ok: true });
    }
  });
  app.put("/api/auth/profile", requireUser, async (req, res) => {
    try {
      const user = req.appUser;
      const b = req.body ?? {};
      const updated = await appDb.updateUserProfile(user.uid, {
        teacherName: typeof b.teacherName === "string" ? b.teacherName.slice(0, 150) : user.teacherName,
        schoolName: typeof b.schoolName === "string" ? b.schoolName.slice(0, 200) : user.schoolName,
        profileJson: {
          tsNumber: String(b.tsNumber ?? user.profileJson.tsNumber ?? "").slice(0, 60),
          employeeNumber: String(b.employeeNumber ?? user.profileJson.employeeNumber ?? "").slice(0, 60),
          jobTitle: String(b.jobTitle ?? user.profileJson.jobTitle ?? "").slice(0, 120),
          district: String(b.district ?? user.profileJson.district ?? "").slice(0, 120),
          province: String(b.province ?? user.profileJson.province ?? "").slice(0, 120),
          department: String(b.department ?? user.profileJson.department ?? "").slice(0, 120),
          defaultBoys: Math.max(0, Math.min(500, Math.round(Number(b.defaultBoys ?? user.profileJson.defaultBoys ?? 0)))),
          defaultGirls: Math.max(0, Math.min(500, Math.round(Number(b.defaultGirls ?? user.profileJson.defaultGirls ?? 0)))),
          academicYear: String(b.academicYear ?? user.profileJson.academicYear ?? "2026").slice(0, 20),
          currentTerm: String(b.currentTerm ?? user.profileJson.currentTerm ?? "Term 1").slice(0, 20),
          ...typeof b.schoolLogoDataUrl === "string" ? {
            schoolLogoDataUrl: b.schoolLogoDataUrl.trim() === "" ? "" : b.schoolLogoDataUrl.trim().length <= 45e4 && /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(
              b.schoolLogoDataUrl.trim()
            ) ? b.schoolLogoDataUrl.trim() : String(user.profileJson.schoolLogoDataUrl ?? "")
          } : {},
          ...b.showSchoolLogo !== void 0 ? { showSchoolLogo: Boolean(b.showSchoolLogo) } : {}
        }
      });
      res.json({ user: updated ? toSafeUser(updated) : toSafeUser(user) });
    } catch {
      res.status(500).json({ error: "Unable to update profile." });
    }
  });
  app.get("/api/data/records", requireUser, async (req, res) => {
    const items = await appDb.listOwned("planningRecords", req.appUser.uid, 200);
    res.json({
      items: items.map((d) => ({
        ...d.data,
        id: d.id,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt
      }))
    });
  });
  app.post("/api/data/records", requireUser, async (req, res) => {
    const user = req.appUser;
    const b = req.body ?? {};
    const id = makeId("doc");
    const data = {
      id,
      ownerId: user.uid,
      schoolId: user.schoolId,
      type: String(b.type || "lesson_plan"),
      title: String(b.title || "Untitled Document").slice(0, 300),
      subject: String(b.subject || "").slice(0, 150),
      grade: String(b.grade || "").slice(0, 100),
      framework: b.framework === "OBC" ? "OBC" : "CBC",
      ...typeof b.schemeId === "string" && b.schemeId ? { schemeId: b.schemeId.slice(0, 128) } : {},
      ...typeof b.forecastId === "string" && b.forecastId ? { forecastId: b.forecastId.slice(0, 128) } : {},
      ...typeof b.lessonPlanId === "string" && b.lessonPlanId ? { lessonPlanId: b.lessonPlanId.slice(0, 128) } : {},
      ...typeof b.weekNumber === "number" ? { weekNumber: Math.max(1, Math.min(52, Math.round(b.weekNumber))) } : {},
      ...typeof b.dayOfWeek === "string" && b.dayOfWeek ? { dayOfWeek: b.dayOfWeek.slice(0, 20) } : {},
      needsSync: false,
      version: 1,
      content: b.content ?? {}
    };
    const saved = await appDb.upsertOwned("planningRecords", {
      id,
      ownerId: user.uid,
      schoolId: user.schoolId,
      data
    });
    res.status(201).json({
      item: { ...saved.data, id: saved.id, createdAt: saved.createdAt, updatedAt: saved.updatedAt }
    });
  });
  app.put("/api/data/records/:id", requireUser, async (req, res) => {
    const user = req.appUser;
    const id = String(req.params.id || "");
    const existing = await appDb.getOwned("planningRecords", id);
    if (!existing) {
      res.status(404).json({ error: "Record not found." });
      return;
    }
    if (existing.ownerId !== user.uid && user.role !== "admin") {
      res.status(403).json({ error: "Not allowed to update this record." });
      return;
    }
    const b = req.body ?? {};
    const title = String(b.title ?? existing.data.title ?? "Untitled").slice(0, 300);
    const nextVersion = Math.max(1, Math.round(Number(existing.data.version) || 1) + 1);
    const updatedData = {
      ...existing.data,
      title,
      version: nextVersion,
      content: b.content ?? existing.data.content
    };
    await appDb.upsertOwned("planningRecords", {
      id,
      ownerId: existing.ownerId,
      schoolId: existing.schoolId || user.schoolId,
      data: updatedData
    });
    let affectedCount = 0;
    const recType = String(existing.data.type || "");
    if (recType === "scheme" || recType === "weekly_forecast") {
      const all = await appDb.listOwned("planningRecords", existing.ownerId, 200);
      const impacted = all.filter(
        (d) => d.id !== id && (recType === "scheme" && d.data.schemeId === id || recType === "weekly_forecast" && d.data.forecastId === id)
      );
      if (impacted.length > 0) {
        affectedCount = impacted.length;
        const noticeText = `Upstream ${recType === "scheme" ? "Scheme of Work" : "Weekly Forecast"} "${title}" was updated to v${nextVersion}. Review this linked document to stay aligned.`;
        for (const dep of impacted.slice(0, 40)) {
          await appDb.upsertOwned("planningRecords", {
            id: dep.id,
            ownerId: dep.ownerId,
            schoolId: dep.schoolId || user.schoolId,
            data: { ...dep.data, needsSync: true, syncNotice: noticeText.slice(0, 500) }
          });
        }
        const ntfId = makeId("ntf");
        await appDb.upsertOwned("notifications", {
          id: ntfId,
          ownerId: existing.ownerId,
          schoolId: existing.schoolId || user.schoolId,
          data: {
            id: ntfId,
            severity: "warning",
            sourceDocId: id,
            sourceDocType: recType,
            sourceTitle: title,
            affectedCount,
            message: `${title} updated to v${nextVersion} \u2014 ${affectedCount} linked document(s) flagged for review.`,
            dismissed: false
          }
        });
      }
    }
    res.json({ ok: true, affectedCount, version: nextVersion });
  });
  app.post("/api/data/records/:id/ack-sync", requireUser, async (req, res) => {
    const user = req.appUser;
    const id = String(req.params.id || "");
    const existing = await appDb.getOwned("planningRecords", id);
    if (!existing) {
      res.status(404).json({ error: "Record not found." });
      return;
    }
    if (existing.ownerId !== user.uid && user.role !== "admin") {
      res.status(403).json({ error: "Not allowed." });
      return;
    }
    await appDb.upsertOwned("planningRecords", {
      id,
      ownerId: existing.ownerId,
      schoolId: existing.schoolId || user.schoolId,
      data: { ...existing.data, needsSync: false, syncNotice: "" }
    });
    res.json({ ok: true });
  });
  app.delete("/api/data/records/:id", requireUser, async (req, res) => {
    const user = req.appUser;
    const id = String(req.params.id || "");
    const existing = await appDb.getOwned("planningRecords", id);
    if (!existing) {
      res.json({ ok: true });
      return;
    }
    if (existing.ownerId !== user.uid && user.role !== "admin") {
      res.status(403).json({ error: "Not allowed." });
      return;
    }
    await appDb.deleteOwned("planningRecords", id);
    res.json({ ok: true });
  });
  app.get("/api/data/notifications", requireUser, async (req, res) => {
    const items = await appDb.listOwned("notifications", req.appUser.uid, 50);
    res.json({
      items: items.map((d) => ({
        id: d.id,
        severity: "warning",
        title: String(d.data.sourceTitle || "Upstream Change Detected"),
        message: String(d.data.message || ""),
        sourceDocumentId: String(d.data.sourceDocId || ""),
        affectedDocumentIds: [],
        dismissed: Boolean(d.data.dismissed),
        createdAt: d.createdAt
      })).filter((n) => !n.dismissed)
    });
  });
  app.post("/api/data/notifications/:id/dismiss", requireUser, async (req, res) => {
    const user = req.appUser;
    const id = String(req.params.id || "");
    const existing = await appDb.getOwned("notifications", id);
    if (!existing) {
      res.json({ ok: true });
      return;
    }
    if (existing.ownerId !== user.uid && user.role !== "admin") {
      res.status(403).json({ error: "Not allowed." });
      return;
    }
    await appDb.upsertOwned("notifications", {
      id,
      ownerId: existing.ownerId,
      schoolId: existing.schoolId || user.schoolId,
      data: { ...existing.data, dismissed: true }
    });
    res.json({ ok: true });
  });
  app.get("/api/data/work-logs", requireUser, async (req, res) => {
    const items = await appDb.listOwned("workLogs", req.appUser.uid, 200);
    res.json({
      items: items.map((d) => {
        const wk = Number(d.data.weekNumber || 1);
        return {
          ...d.data,
          id: d.id,
          weekNumber: wk,
          plannedDate: `Week ${wk}`,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt
        };
      }).sort((a, b) => a.weekNumber - b.weekNumber)
    });
  });
  app.post("/api/data/work-logs", requireUser, async (req, res) => {
    const user = req.appUser;
    const b = req.body ?? {};
    const id = makeId("wlog");
    const saved = await appDb.upsertOwned("workLogs", {
      id,
      ownerId: user.uid,
      schoolId: user.schoolId,
      data: {
        id,
        schemeId: typeof b.schemeId === "string" ? b.schemeId.slice(0, 128) : "manual-scheme",
        framework: b.framework === "OBC" ? "OBC" : "CBC",
        grade: String(b.grade || "").slice(0, 100),
        subject: String(b.subject || "").slice(0, 150),
        term: String(b.term || "Term 1").slice(0, 20),
        academicYear: String(b.academicYear || (/* @__PURE__ */ new Date()).getUTCFullYear()).slice(0, 20),
        weekNumber: Math.max(1, Math.min(52, Math.round(Number(b.weekNumber) || 1))),
        topic: String(b.topic || "Topic").slice(0, 300),
        subTopic: String(b.subTopic || "").slice(0, 300),
        specificOutcome: String(b.specificOutcome || "").slice(0, 1e3),
        status: String(b.status || "planned"),
        dateTaught: String(b.dateTaught || "").slice(0, 40),
        challengesEncountered: String(b.challengesEncountered || "").slice(0, 1500),
        remedialActivities: String(b.remedialActivities || "").slice(0, 1500),
        teacherRemarks: String(b.teacherRemarks || "").slice(0, 1500)
      }
    });
    res.status(201).json({
      item: { ...saved.data, id: saved.id, createdAt: saved.createdAt, updatedAt: saved.updatedAt }
    });
  });
  app.post("/api/data/work-logs/bulk", requireUser, async (req, res) => {
    const user = req.appUser;
    const entries = Array.isArray((req.body ?? {}).entries) ? req.body.entries : [];
    let count = 0;
    for (const b of entries.slice(0, 60)) {
      const id = makeId("wlog");
      await appDb.upsertOwned("workLogs", {
        id,
        ownerId: user.uid,
        schoolId: user.schoolId,
        data: {
          id,
          schemeId: typeof b.schemeId === "string" ? b.schemeId.slice(0, 128) : "manual-scheme",
          framework: b.framework === "OBC" ? "OBC" : "CBC",
          grade: String(b.grade || "").slice(0, 100),
          subject: String(b.subject || "").slice(0, 150),
          term: String(b.term || "Term 1").slice(0, 20),
          academicYear: String(b.academicYear || (/* @__PURE__ */ new Date()).getUTCFullYear()).slice(0, 20),
          weekNumber: Math.max(1, Math.min(52, Math.round(Number(b.weekNumber) || 1))),
          topic: String(b.topic || "Topic").slice(0, 300),
          subTopic: String(b.subTopic || "").slice(0, 300),
          specificOutcome: String(b.specificOutcome || "").slice(0, 1e3),
          status: "planned",
          dateTaught: "",
          challengesEncountered: "",
          remedialActivities: "",
          teacherRemarks: ""
        }
      });
      count++;
    }
    res.status(201).json({ count });
  });
  app.put("/api/data/work-logs/:id", requireUser, async (req, res) => {
    const user = req.appUser;
    const id = String(req.params.id || "");
    const existing = await appDb.getOwned("workLogs", id);
    if (!existing) {
      res.status(404).json({ error: "Work log not found." });
      return;
    }
    if (existing.ownerId !== user.uid && user.role !== "admin") {
      res.status(403).json({ error: "Not allowed." });
      return;
    }
    const b = req.body ?? {};
    await appDb.upsertOwned("workLogs", {
      id,
      ownerId: existing.ownerId,
      schoolId: existing.schoolId || user.schoolId,
      data: {
        ...existing.data,
        ...b.status !== void 0 ? { status: String(b.status) } : {},
        ...b.dateTaught !== void 0 ? { dateTaught: String(b.dateTaught).slice(0, 40) } : {},
        ...b.challengesEncountered !== void 0 ? { challengesEncountered: String(b.challengesEncountered).slice(0, 1500) } : {},
        ...b.remedialActivities !== void 0 ? { remedialActivities: String(b.remedialActivities).slice(0, 1500) } : {},
        ...b.teacherRemarks !== void 0 ? { teacherRemarks: String(b.teacherRemarks).slice(0, 1500) } : {},
        ...b.topic !== void 0 ? { topic: String(b.topic).slice(0, 300) } : {},
        ...b.subTopic !== void 0 ? { subTopic: String(b.subTopic).slice(0, 300) } : {},
        ...b.specificOutcome !== void 0 ? { specificOutcome: String(b.specificOutcome).slice(0, 1e3) } : {}
      }
    });
    res.json({ ok: true });
  });
  app.delete("/api/data/work-logs/:id", requireUser, async (req, res) => {
    const user = req.appUser;
    const id = String(req.params.id || "");
    const existing = await appDb.getOwned("workLogs", id);
    if (!existing) {
      res.json({ ok: true });
      return;
    }
    if (existing.ownerId !== user.uid && user.role !== "admin") {
      res.status(403).json({ error: "Not allowed." });
      return;
    }
    await appDb.deleteOwned("workLogs", id);
    res.json({ ok: true });
  });
  app.get("/api/schools/:schoolId/members", requireAdmin, asyncHandler(async (req, res) => {
    const scope = String(req.query.scope || "").toLowerCase();
    if (scope === "all") {
      const users = await appDb.listUsers();
      res.json({
        items: users.map((u) => ({
          uid: u.uid,
          schoolId: u.schoolId,
          schoolName: u.schoolName,
          displayName: u.teacherName,
          email: u.email,
          role: u.role,
          status: isUserSuspended(u) ? "inactive" : "active",
          createdAt: u.createdAt,
          updatedAt: u.updatedAt
        }))
      });
      return;
    }
    const schoolId = sanitizeId(String(req.params.schoolId || req.appUser.schoolId), "school");
    const members = await appDb.listSchoolMembers(schoolId);
    res.json({
      items: members.map((m) => ({
        uid: String(m.data.uid || m.id),
        schoolId: String(m.data.schoolId || schoolId),
        displayName: String(m.data.displayName || "Educator"),
        email: String(m.data.email || ""),
        role: m.data.role === "admin" ? "admin" : "teacher",
        status: m.data.status === "inactive" ? "inactive" : "active",
        createdAt: m.createdAt,
        updatedAt: m.updatedAt
      }))
    });
  }));
  app.put("/api/schools/:schoolId/members/:memberUid", requireAdmin, asyncHandler(async (req, res) => {
    const fallbackSchoolId = sanitizeId(String(req.params.schoolId || ""), "school");
    const memberUid = String(req.params.memberUid || "").trim();
    if (!memberUid) {
      res.status(400).json({ error: "Valid user ID is required." });
      return;
    }
    const b = req.body ?? {};
    const role = b.role === "admin" ? "admin" : "teacher";
    const status = b.status === "inactive" ? "inactive" : "active";
    const existing = await appDb.findUserByUid(memberUid);
    if (!existing) {
      res.status(404).json({ error: "User account not found." });
      return;
    }
    const targetSchoolId = existing.schoolId || fallbackSchoolId;
    await appDb.updateUserProfile(memberUid, { role });
    await appDb.upsertSchoolMember(targetSchoolId, memberUid, {
      uid: memberUid,
      schoolId: targetSchoolId,
      displayName: existing.teacherName || "Educator",
      email: existing.email || "",
      role,
      status
    });
    res.json({ ok: true });
  }));
  app.patch("/api/admin/users/:uid", requireAdmin, asyncHandler(async (req, res) => {
    const uid = String(req.params.uid || "").trim();
    if (!uid || uid.length > 96) {
      res.status(400).json({ error: "Valid user ID is required." });
      return;
    }
    const existing = await appDb.findUserByUid(uid);
    if (!existing) {
      res.status(404).json({ error: "User account not found." });
      return;
    }
    const b = req.body ?? {};
    const isSelf = uid === req.appUser.uid;
    let nextRole = existing.role;
    if (b.role === "admin" || b.role === "teacher") {
      if (isSelf && b.role !== "admin") {
        res.status(400).json({ error: "You cannot remove your own admin role." });
        return;
      }
      nextRole = b.role;
    }
    let nextAccountStatus = isUserSuspended(existing) ? "suspended" : "active";
    if (b.accountStatus === "active" || b.accountStatus === "suspended") {
      if (isSelf && b.accountStatus === "suspended") {
        res.status(400).json({ error: "You cannot suspend your own account." });
        return;
      }
      nextAccountStatus = b.accountStatus;
    }
    const nextTeacherName = typeof b.teacherName === "string" && b.teacherName.trim() ? b.teacherName.trim().slice(0, 150) : existing.teacherName;
    const schoolProvided = typeof b.schoolName === "string";
    const schoolIdProvided = typeof b.schoolId === "string";
    let nextSchoolName = existing.schoolName;
    let schoolIdOverride;
    if (schoolIdProvided && b.schoolId) {
      const targetSchool = await appDb.getSchool(sanitizeId(String(b.schoolId), "school"));
      if (targetSchool) {
        schoolIdOverride = targetSchool.id;
        nextSchoolName = String(targetSchool.data?.name || b.schoolName || existing.schoolName).trim().slice(0, 200);
      } else if (schoolProvided) {
        nextSchoolName = String(b.schoolName).trim().slice(0, 200);
      }
    } else if (schoolProvided) {
      nextSchoolName = String(b.schoolName).trim().slice(0, 200);
    }
    const updated = await appDb.updateUserProfile(uid, {
      teacherName: nextTeacherName,
      schoolName: nextSchoolName,
      schoolIdOverride,
      allowEmptySchool: schoolProvided || schoolIdProvided,
      role: nextRole,
      profileJson: {
        accountStatus: nextAccountStatus
      }
    });
    if (nextAccountStatus === "suspended") {
      await appDb.revokeAllUserSessions(uid);
    }
    res.json({
      user: updated ? { ...toSafeUser(updated), accountStatus: nextAccountStatus } : null
    });
  }));
  app.post("/api/admin/users/:uid/reset-password", requireAdmin, asyncHandler(async (req, res) => {
    const uid = String(req.params.uid || "").trim();
    if (!uid || uid.length > 96) {
      res.status(400).json({ error: "Valid user ID is required." });
      return;
    }
    const b = req.body ?? {};
    const newPassword = String(b.password || "");
    if (newPassword.length < 8) {
      res.status(400).json({ error: "New password must be at least 8 characters long." });
      return;
    }
    if (newPassword.length > 200) {
      res.status(400).json({ error: "Password is too long." });
      return;
    }
    const ok = await appDb.resetUserPassword(uid, newPassword);
    if (!ok) {
      res.status(404).json({ error: "User account not found." });
      return;
    }
    res.json({ ok: true });
  }));
  app.delete("/api/admin/users/:uid", requireAdmin, asyncHandler(async (req, res) => {
    const uid = String(req.params.uid || "").trim();
    if (!uid || uid.length > 96) {
      res.status(400).json({ error: "Valid user ID is required." });
      return;
    }
    if (uid === req.appUser.uid) {
      res.status(400).json({ error: "You cannot delete your own admin account." });
      return;
    }
    const ok = await appDb.deleteUserAccount(uid);
    if (!ok) {
      res.status(404).json({ error: "User account not found." });
      return;
    }
    removeServerSubscription(uid);
    res.json({ ok: true });
  }));
  app.get("/api/admin/schools", requireAdmin, asyncHandler(async (_req, res) => {
    const [schoolDocs, users] = await Promise.all([appDb.listSchools(), appDb.listUsers()]);
    const byId = /* @__PURE__ */ new Map();
    for (const s of schoolDocs) {
      byId.set(s.id, {
        id: s.id,
        name: String(s.data?.name || s.id),
        district: String(s.data?.district || ""),
        province: String(s.data?.province || ""),
        status: s.data?.status === "suspended" ? "suspended" : "active",
        maxTeachers: Math.max(1, Math.min(5e3, Math.round(Number(s.data?.maxTeachers) || 25))),
        memberCount: 0,
        activeCount: 0,
        suspendedCount: 0,
        ownerId: typeof s.data?.ownerId === "string" ? s.data.ownerId : void 0,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
      });
    }
    for (const u of users) {
      if (u.role === "admin" || !u.schoolId) continue;
      let entry = byId.get(u.schoolId);
      if (!entry) {
        entry = {
          id: u.schoolId,
          name: u.schoolName || u.schoolId,
          district: String(u.profileJson?.district || ""),
          province: String(u.profileJson?.province || ""),
          status: "active",
          maxTeachers: 25,
          memberCount: 0,
          activeCount: 0,
          suspendedCount: 0,
          createdAt: u.createdAt,
          updatedAt: u.updatedAt
        };
        byId.set(u.schoolId, entry);
      }
      entry.memberCount++;
      if (isUserSuspended(u)) entry.suspendedCount++;
      else entry.activeCount++;
    }
    const items = Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
    res.json({ items });
  }));
  app.post("/api/admin/schools", requireAdmin, asyncHandler(async (req, res) => {
    const b = req.body ?? {};
    const name = String(b.name || "").trim().slice(0, 200);
    if (!name) {
      res.status(400).json({ error: "School name is required." });
      return;
    }
    const id = sanitizeId(String(b.id || name), "school");
    const existing = await appDb.getSchool(id);
    if (existing) {
      res.status(409).json({ error: "A school with that name already exists." });
      return;
    }
    const district = String(b.district || "").trim().slice(0, 120);
    const province = String(b.province || "").trim().slice(0, 120);
    const maxTeachers = Math.max(1, Math.min(5e3, Math.round(Number(b.maxTeachers) || 25)));
    const status = b.status === "suspended" ? "suspended" : "active";
    await appDb.upsertSchool(id, {
      id,
      name,
      district,
      province,
      status,
      maxTeachers,
      ownerId: req.appUser.uid
    });
    res.status(201).json({
      item: {
        id,
        name,
        district,
        province,
        status,
        maxTeachers,
        memberCount: 0,
        activeCount: 0,
        suspendedCount: 0,
        ownerId: req.appUser.uid
      }
    });
  }));
  app.patch("/api/admin/schools/:schoolId", requireAdmin, asyncHandler(async (req, res) => {
    const schoolId = sanitizeId(String(req.params.schoolId || ""), "school");
    const existing = await appDb.getSchool(schoolId);
    const allUsers = await appDb.listUsers();
    const matchingUsers = allUsers.filter((u) => u.role !== "admin" && u.schoolId === schoolId);
    if (!existing && matchingUsers.length === 0) {
      res.status(404).json({ error: "School not found." });
      return;
    }
    const prevData = existing?.data || {};
    const b = req.body ?? {};
    const nextName = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 200) : String(prevData.name || matchingUsers[0]?.schoolName || schoolId);
    const nextDistrict = typeof b.district === "string" ? b.district.trim().slice(0, 120) : String(prevData.district || "");
    const nextProvince = typeof b.province === "string" ? b.province.trim().slice(0, 120) : String(prevData.province || "");
    const nextMaxTeachers = b.maxTeachers !== void 0 ? Math.max(1, Math.min(5e3, Math.round(Number(b.maxTeachers) || 25))) : Math.max(1, Math.min(5e3, Math.round(Number(prevData.maxTeachers) || 25)));
    const nextStatus = b.status === "suspended" ? "suspended" : b.status === "active" ? "active" : prevData.status === "suspended" ? "suspended" : "active";
    await appDb.upsertSchool(schoolId, {
      ...prevData,
      id: schoolId,
      name: nextName,
      district: nextDistrict,
      province: nextProvince,
      maxTeachers: nextMaxTeachers,
      status: nextStatus
    });
    if (nextName !== String(prevData.name || "")) {
      await appDb.syncSchoolNameForUsers(schoolId, nextName);
    }
    if (nextStatus === "suspended") {
      await Promise.all(matchingUsers.map((u) => appDb.revokeAllUserSessions(u.uid)));
    }
    const activeCount = matchingUsers.filter((u) => !isUserSuspended(u)).length;
    res.json({
      item: {
        id: schoolId,
        name: nextName,
        district: nextDistrict,
        province: nextProvince,
        status: nextStatus,
        maxTeachers: nextMaxTeachers,
        memberCount: matchingUsers.length,
        activeCount,
        suspendedCount: matchingUsers.length - activeCount
      }
    });
  }));
  app.delete("/api/admin/schools/:schoolId", requireAdmin, asyncHandler(async (req, res) => {
    const schoolId = sanitizeId(String(req.params.schoolId || ""), "school");
    const deleted = await appDb.deleteSchool(schoolId);
    if (!deleted) {
      res.status(404).json({ error: "School not found." });
      return;
    }
    res.json({ ok: true });
  }));
  app.post("/api/data/curriculum-mirror", requireAdmin, asyncHandler(async (req, res) => {
    const b = req.body ?? {};
    const id = sanitizeId(String(b.id || ""), "cur");
    await appDb.upsertDoc("curriculumMirror", id, b);
    res.json({ ok: true });
  }));
  app.get("/api/billing/packages", requireUser, asyncHandler(async (_req, res) => {
    const items = await appDb.listDocs("packages");
    res.json({
      items: items.map((d) => ({ ...d.data, id: d.id, createdAt: d.createdAt, updatedAt: d.updatedAt }))
    });
  }));
  app.post("/api/billing/packages", requireAdmin, asyncHandler(async (req, res) => {
    const b = req.body ?? {};
    const name = String(b.name || "").trim();
    if (!name) {
      res.status(400).json({ error: "Package name is required." });
      return;
    }
    const id = sanitizeId(String(b.id || name || "pkg"), "pkg");
    const saved = await appDb.upsertDoc("packages", id, { ...b, id, name: name.slice(0, 120) });
    res.json({ item: { ...saved.data, id: saved.id, createdAt: saved.createdAt, updatedAt: saved.updatedAt } });
  }));
  app.post("/api/billing/packages/seed", requireAdmin, asyncHandler(async (req, res) => {
    const list = Array.isArray((req.body ?? {}).packages) ? req.body.packages.filter((p) => p && typeof p === "object") : [];
    let count = 0;
    for (const pkg of list.slice(0, 30)) {
      const id = sanitizeId(String(pkg.id || pkg.name || "pkg"), "pkg");
      await appDb.upsertDoc("packages", id, { ...pkg, id });
      count++;
    }
    res.json({ count });
  }));
  app.delete("/api/billing/packages/:id", requireAdmin, asyncHandler(async (req, res) => {
    await appDb.deleteDoc("packages", sanitizeId(String(req.params.id || ""), "pkg"));
    res.json({ ok: true });
  }));
  app.get("/api/billing/config", requireUser, asyncHandler(async (_req, res) => {
    const doc = await appDb.getDoc("billingConfig", "default");
    res.json({ item: doc ? { ...doc.data, id: "default", updatedAt: doc.updatedAt } : null });
  }));
  app.put("/api/billing/config", requireAdmin, asyncHandler(async (req, res) => {
    const b = req.body ?? {};
    const saved = await appDb.upsertDoc("billingConfig", "default", { ...b, id: "default" });
    setRequirePaidAccess(Boolean(b.requirePaidAccess));
    res.json({ item: { ...saved.data, id: "default", updatedAt: saved.updatedAt } });
  }));
  app.get("/api/billing/my-subscription", requireUser, asyncHandler(async (req, res) => {
    const doc = await appDb.getDoc("subscriptions", req.appUser.uid);
    res.json({ item: doc ? { ...doc.data, uid: doc.id, createdAt: doc.createdAt, updatedAt: doc.updatedAt } : null });
  }));
  app.get("/api/billing/subscribers", requireAdmin, asyncHandler(async (_req, res) => {
    const users = await appDb.listUsers();
    res.json({
      items: users.map((u) => ({
        uid: u.uid,
        email: u.email,
        teacherName: u.teacherName,
        role: u.role,
        schoolId: u.schoolId,
        schoolName: u.schoolName,
        accountStatus: isUserSuspended(u) ? "suspended" : "active",
        createdAt: u.createdAt,
        updatedAt: u.updatedAt
      }))
    });
  }));
  app.get("/api/billing/subscriptions", requireAdmin, asyncHandler(async (_req, res) => {
    const items = await appDb.listDocs("subscriptions");
    res.json({
      items: items.map((d) => ({ ...d.data, uid: d.id, createdAt: d.createdAt, updatedAt: d.updatedAt }))
    });
  }));
  app.put("/api/billing/subscriptions/:uid", requireAdmin, asyncHandler(async (req, res) => {
    const rawUid = String(req.params.uid || "").trim();
    if (!rawUid || rawUid.length > 96) {
      res.status(400).json({ error: "Valid subscriber user ID is required." });
      return;
    }
    const b = req.body ?? {};
    const targetUser = await appDb.findUserByUid(rawUid);
    const pkgId = typeof b.packageId === "string" ? b.packageId.trim() : "";
    const pkgDoc = pkgId ? await appDb.getDoc("packages", pkgId) : null;
    if (!targetUser && !b.email && !pkgDoc) {
      res.status(404).json({ error: "Subscriber account not found." });
      return;
    }
    const payload = buildSubscriptionPayload({
      uid: rawUid,
      body: b,
      user: targetUser,
      pkgData: pkgDoc?.data ?? null,
      adminEmail: req.appUser.email
    });
    const saved = await appDb.upsertDoc("subscriptions", rawUid, payload);
    safeSyncServerSubscription(rawUid, saved.data);
    res.json({ item: { ...saved.data, uid: rawUid, createdAt: saved.createdAt, updatedAt: saved.updatedAt } });
  }));
  app.delete("/api/billing/subscriptions/:uid", requireAdmin, asyncHandler(async (req, res) => {
    const uid = String(req.params.uid || "").trim();
    if (!uid || uid.length > 96) {
      res.status(400).json({ error: "Valid subscriber user ID is required." });
      return;
    }
    await appDb.deleteDoc("subscriptions", uid);
    try {
      removeServerSubscription(uid);
    } catch (err) {
      console.warn("Warning: failed to remove subscription from billing-gate:", err);
    }
    res.json({ ok: true });
  }));
  app.get("/api/billing/payments/mine", requireUser, asyncHandler(async (req, res) => {
    const items = await appDb.listPayments(req.appUser.uid);
    res.json({
      items: items.map((d) => ({ ...d.data, id: d.id, createdAt: d.createdAt, updatedAt: d.updatedAt }))
    });
  }));
  app.get("/api/billing/payments", requireAdmin, asyncHandler(async (_req, res) => {
    const items = await appDb.listPayments();
    res.json({
      items: items.map((d) => ({ ...d.data, id: d.id, createdAt: d.createdAt, updatedAt: d.updatedAt }))
    });
  }));
  app.post("/api/billing/payments", requireUser, asyncHandler(async (req, res) => {
    const user = req.appUser;
    const b = req.body ?? {};
    const id = makeId("pay");
    const schoolId = sanitizeId(String(b.schoolId || user.schoolId), "default-school");
    const amountRaw = Number(b.amountZmw);
    const amountZmw = Number.isFinite(amountRaw) ? Math.max(0, Math.min(1e6, amountRaw)) : 0;
    const teacherCountRaw = Math.round(Number(b.teacherCount));
    const teacherCount = Number.isFinite(teacherCountRaw) ? Math.max(1, Math.min(5e3, teacherCountRaw)) : 1;
    const allowedProviders = ["mtn", "airtel", "zamtel", "bank"];
    const providerRaw = String(b.provider || "mtn").trim().toLowerCase();
    const provider = allowedProviders.includes(providerRaw) ? providerRaw : "mtn";
    const saved = await appDb.upsertPayment({
      id,
      userId: user.uid,
      schoolId,
      data: {
        id,
        userId: user.uid,
        userEmail: user.email,
        userName: String(b.userName || user.teacherName).slice(0, 150),
        schoolId,
        schoolName: String(b.schoolName || user.schoolName || "").slice(0, 200),
        packageId: String(b.packageId || "").slice(0, 100),
        packageName: String(b.packageName || "Plan").slice(0, 150),
        planType: b.planType === "school" ? "school" : "individual",
        teacherCount,
        amountZmw,
        currency: "ZMW",
        provider,
        payerPhone: String(b.payerPhone || "").slice(0, 40),
        transactionRef: String(b.transactionRef || "").slice(0, 120),
        smsExcerpt: String(b.smsExcerpt || "").slice(0, 600),
        status: "pending"
      }
    });
    res.status(201).json({
      item: { ...saved.data, id: saved.id, createdAt: saved.createdAt, updatedAt: saved.updatedAt }
    });
  }));
  app.post("/api/billing/payments/:id/approve", requireAdmin, asyncHandler(async (req, res) => {
    const id = String(req.params.id || "");
    const existing = await appDb.getPayment(id);
    if (!existing) {
      res.status(404).json({ error: "Payment not found." });
      return;
    }
    const b = req.body ?? {};
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const updatedPay = {
      ...existing.data,
      status: "verified",
      reviewedBy: req.appUser.email,
      reviewedAt: now,
      reviewNote: String(b.reviewNote || "").slice(0, 500)
    };
    await appDb.upsertPayment({
      id,
      userId: existing.userId || String(existing.data.userId || ""),
      schoolId: existing.schoolId || String(existing.data.schoolId || "default-school"),
      data: updatedPay
    });
    if (b.subscription && typeof b.subscription === "object") {
      const subData = b.subscription;
      const subUid = String(subData.uid || existing.userId || existing.data.userId || "");
      if (subUid) {
        const savedSub = await appDb.upsertDoc("subscriptions", subUid, { ...subData, uid: subUid });
        safeSyncServerSubscription(subUid, savedSub.data);
      }
    }
    res.json({ ok: true });
  }));
  app.post("/api/billing/payments/:id/reject", requireAdmin, asyncHandler(async (req, res) => {
    const id = String(req.params.id || "");
    const existing = await appDb.getPayment(id);
    if (!existing) {
      res.status(404).json({ error: "Payment not found." });
      return;
    }
    const b = req.body ?? {};
    await appDb.upsertPayment({
      id,
      userId: existing.userId || String(existing.data.userId || ""),
      schoolId: existing.schoolId || String(existing.data.schoolId || "default-school"),
      data: {
        ...existing.data,
        status: "rejected",
        reviewedBy: req.appUser.email,
        reviewedAt: (/* @__PURE__ */ new Date()).toISOString(),
        reviewNote: String(b.reviewNote || "Transaction could not be verified.").slice(0, 500)
      }
    });
    res.json({ ok: true });
  }));
  app.post("/api/billing/usage", requireUser, asyncHandler(async (req, res) => {
    const user = req.appUser;
    const b = req.body ?? {};
    const periodKey = currentPeriodKey();
    await appDb.logUsage({
      id: makeId("use"),
      userId: user.uid,
      periodKey,
      data: {
        userId: user.uid,
        action: b.action === "refine" ? "refine" : "generate",
        docType: String(b.docType || "lesson_plan"),
        framework: b.framework === "OBC" ? "OBC" : "CBC",
        periodKey
      }
    });
    res.json({ ok: true });
  }));
  app.get("/api/billing/usage/count", requireUser, asyncHandler(async (req, res) => {
    const count = await appDb.countUsage(req.appUser.uid, currentPeriodKey());
    res.json({ count });
  }));
  app.get("/api/settings/document-orientations", async (_req, res) => {
    try {
      const doc = await appDb.getDoc("billingConfig", "document_orientations");
      const defaults = normalizeOrientationSettings(doc?.data);
      res.setHeader("Cache-Control", "no-store");
      res.json({
        defaults,
        updatedAt: doc?.updatedAt || null,
        updatedBy: typeof doc?.data?.updatedBy === "string" ? doc.data.updatedBy : null
      });
    } catch {
      res.json({
        defaults: { ...DEFAULT_DOCUMENT_ORIENTATIONS },
        updatedAt: null,
        updatedBy: null
      });
    }
  });
  app.put("/api/admin/settings/document-orientations", requireAdmin, async (req, res) => {
    try {
      const b = req.body ?? {};
      const normalized = normalizeOrientationSettings(b);
      const saved = await appDb.upsertDoc("billingConfig", "document_orientations", {
        id: "document_orientations",
        defaults: normalized,
        updatedBy: req.appUser.email
      });
      res.json({
        defaults: normalized,
        updatedAt: saved.updatedAt,
        updatedBy: req.appUser.email
      });
    } catch {
      res.status(500).json({ error: "Unable to save document orientation settings." });
    }
  });
  app.post("/api/billing/payments/check-status", requireUser, async (req, res) => {
    try {
      const user = req.appUser;
      const body = req.body ?? {};
      const refQuery = String(body.transactionRef || "").trim().toLowerCase();
      const myPayments = await appDb.listPayments(user.uid);
      const matching = refQuery ? myPayments.find(
        (p) => String(p.data.transactionRef || "").trim().toLowerCase() === refQuery
      ) : myPayments[0];
      const subDoc = await appDb.getDoc("subscriptions", user.uid);
      const isVerified = matching?.data?.status === "verified";
      const subData = subDoc?.data ?? null;
      const subActive = subData && (subData.status === "active" || subData.status === "trial") && Date.parse(String(subData.expiresAt || "")) > Date.now();
      res.json({
        ok: true,
        found: Boolean(matching),
        paymentStatus: matching ? String(matching.data.status || "pending") : null,
        transactionRef: matching ? String(matching.data.transactionRef || "") : null,
        autoActivated: Boolean(isVerified && subActive),
        subscription: subDoc ? { ...subDoc.data, uid: subDoc.id } : null
      });
    } catch {
      res.status(500).json({ error: "Unable to check payment verification status." });
    }
  });
}

// server/curriculumDb.ts
import crypto4 from "crypto";
import fs3 from "fs";
import path4 from "path";

// src/data/zambiaCurriculum.ts
var ZAMBIAN_GRADES = [
  { label: "ECE (3\u20135 Years)", level: "Primary" },
  { label: "Grade 1", level: "Primary" },
  { label: "Grade 2", level: "Primary" },
  { label: "Grade 3", level: "Primary" },
  { label: "Grade 4", level: "Primary" },
  { label: "Grade 5", level: "Primary" },
  { label: "Grade 6", level: "Primary" },
  { label: "Grade 7 (ECZ Primary)", level: "Primary" },
  { label: "Form 1 / Grade 8", level: "Junior Secondary" },
  { label: "Form 2 / Grade 9 (ECZ Junior)", level: "Junior Secondary" },
  { label: "Form 3 / Grade 10", level: "Senior Secondary" },
  { label: "Form 4 / Grade 11", level: "Senior Secondary" },
  { label: "Grade 12 (ECZ School Cert)", level: "Senior Secondary" },
  { label: "Form 5 (A-Level)", level: "Senior Secondary" },
  { label: "Form 6 (A-Level)", level: "Senior Secondary" }
];
var SUBJECTS_BY_LEVEL = {
  Primary: [
    "Mathematics",
    "English Language",
    "Integrated Science",
    "Social Studies",
    "Icibemba",
    "Cinyanja",
    "Chitonga",
    "Silozi",
    "Kikaonde",
    "Lunda",
    "Luvale",
    "Expressive Arts",
    "Technology Studies",
    "Home Economics",
    "Hospitality Management",
    "Zambian Sign Language"
  ],
  "Junior Secondary": [
    "Mathematics",
    "English Language",
    "Integrated Science",
    "Biology",
    "Chemistry",
    "Physics",
    "Social Studies",
    "Civic Education",
    "Geography",
    "History",
    "Business Studies",
    "Commerce",
    "Principles of Accounts",
    "Computer Studies",
    "Computer Science",
    "Information and Communication Technology",
    "Agricultural Science",
    "Religious Education",
    "Religious Education (2044)",
    "Religious Education (2046)",
    "Home Economics",
    "Food and Nutrition",
    "Fashion and Fabrics",
    "Hospitality Management",
    "Design and Technology",
    "Physical Education",
    "Art and Design",
    "Music Art",
    "Literature in English",
    "French",
    "Chinese",
    "Travel and Tourism",
    "Icibemba",
    "Cinyanja",
    "Chitonga",
    "Silozi",
    "Kikaonde",
    "Lunda",
    "Luvale"
  ],
  "Senior Secondary": [
    "Mathematics",
    "English Language",
    "Civic Education",
    "Biology",
    "Chemistry",
    "Physics",
    "Agricultural Science",
    "Geography",
    "History",
    "Computer Studies",
    "Computer Science",
    "Information and Communication Technology",
    "Business Studies",
    "Accounting",
    "Economics",
    "Commerce",
    "Principles of Accounts",
    "Religious Education (2044)",
    "Religious Education (2046)",
    "Home Economics",
    "Food and Nutrition",
    "Fashion and Fabrics",
    "Hospitality Management",
    "Design and Technology",
    "Textile Design and Technology",
    "Physical Education",
    "Art and Design",
    "Musical Art",
    "Literature in English",
    "Literature in Zambian Languages",
    "French",
    "Chinese",
    "Travel and Tourism",
    "Icibemba",
    "Cinyanja",
    "Chitonga",
    "Silozi",
    "Kikaonde",
    "Lunda",
    "Luvale"
  ]
};
var ZAMBIAN_SUBJECTS = Array.from(
  /* @__PURE__ */ new Set([
    ...SUBJECTS_BY_LEVEL.Primary,
    ...SUBJECTS_BY_LEVEL["Junior Secondary"],
    ...SUBJECTS_BY_LEVEL["Senior Secondary"]
  ])
);
var DEFAULT_TEACHER_PROFILE = {
  teacherName: "Mutale Mwamba",
  tsNumber: "TS-2019-04821",
  employeeNumber: "EMP-2019-1142",
  jobTitle: "Class Teacher",
  schoolName: "Kabulonga Girls Secondary School",
  district: "Lusaka",
  province: "Lusaka",
  department: "Natural Sciences & Mathematics",
  defaultBoys: 26,
  defaultGirls: 28,
  academicYear: "2026",
  currentTerm: "Term 1"
};
var ZAMBIA_SYLLABUS_BANK = [
  // ==================== UNITS FROM MINISTRY SAMPLES ====================
  {
    id: "cdc-mat-p5-rel",
    code: "5.14",
    framework: "OBC",
    level: "Primary",
    grade: "Grade 5",
    subject: "Mathematics",
    term: "Term 3",
    topic: "5.14 - Relations and Mappings",
    subTopics: [
      "One-to-many relations using whole numbers up to 100 000",
      "Many-to-one relations and arrow diagrams",
      "Factor-of and multiple-of mappings"
    ],
    specificOutcomes: [
      "5.14.1 - Illustrate one-to-many and many-to-one relations using whole numbers up to 100 000",
      "Classify real-life and numerical relations using arrow diagrams and ordered pairs"
    ],
    competences: ["Logical Reasoning", "Pattern Recognition", "Problem Solving"],
    values: ["Accuracy", "Cooperation"],
    crossCuttingIssues: ["Local Market Numeracy"],
    recommendedAids: ["Chalkboard", "3 charts showing arrow diagrams", "Number cards (2, 3, 4, 6, 8, 12, 24, 36)"]
  },
  {
    id: "cdc-he-p4-sew",
    code: "4.8",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 4",
    subject: "Home Economics",
    term: "Term 3",
    topic: "4.8 Sewing",
    subTopics: [
      "4.8.1 Basic sewing skills"
    ],
    specificOutcomes: [
      "4.8.1.1 Develop the basic sewing skills (threading needle, tying knots, basic stitches)"
    ],
    competences: ["Practical Craftsmanship", "Creativity"],
    values: ["Patience", "Neatness"],
    crossCuttingIssues: ["Entrepreneurship"],
    recommendedAids: ["Simple sewing tools", "Needles, thread, fabric pieces"]
  },
  {
    id: "cdc-he-p4-craft",
    code: "4.9",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 4",
    subject: "Home Economics",
    term: "Term 3",
    topic: "4.9 Crafts",
    subTopics: [
      "4.9.1 Knitting",
      "4.9.2 Crocheting"
    ],
    specificOutcomes: [
      "4.9.1.1 Knit articles using basic knitting stitches and yarn",
      "4.9.2.1 Crochet simple articles skillfully"
    ],
    competences: ["Fine Motor Coordination", "Creative Enterprise"],
    values: ["Diligence", "Thrift"],
    crossCuttingIssues: ["Entrepreneurship"],
    recommendedAids: ["Knitting needles", "Crochet hooks", "Yarn samples"]
  },
  {
    id: "cdc-he-p4-cons",
    code: "4.10",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 4",
    subject: "Home Economics",
    term: "Term 3",
    topic: "4.10 Consumer education",
    subTopics: [
      "4.10.1 Consumer rights and protection"
    ],
    specificOutcomes: [
      "4.10.1.1 Practise consumer rights and protection"
    ],
    competences: ["Financial Literacy", "Critical Thinking"],
    values: ["Honesty", "Informed Decision-Making"],
    crossCuttingIssues: ["Consumer Protection"],
    recommendedAids: ["Sample product packaging", "Role-play shopping props"]
  },
  {
    id: "cdc-he-p5-needle",
    code: "5.1",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 5",
    subject: "Home Economics",
    term: "Term 3",
    topic: "5.1 Needlework",
    subTopics: [
      "5.1.1 Tools",
      "5.1.2 Measuring cards and safety"
    ],
    specificOutcomes: [
      "5.1.1.1 Use needlework tools correctly",
      "5.1.1.2 Make a measuring card"
    ],
    competences: ["Precision", "Practical Life Skills"],
    values: ["Safety", "Care for tools"],
    crossCuttingIssues: ["Entrepreneurship"],
    recommendedAids: ["Needlework tools kit", "Manila card strips", "Rulers and tape measures"]
  },
  {
    id: "cdc-he-p5-proc",
    code: "5.2",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 5",
    subject: "Home Economics",
    term: "Term 3",
    topic: "5.2 Processes",
    subTopics: [
      "5.2.1 Stitches",
      "5.2.2 Seams"
    ],
    specificOutcomes: [
      "5.2.1.1 Make samples and articles using different stitches",
      "5.2.2.1 Sew samples of different seams (plain, French, overcast)"
    ],
    competences: ["Garment Construction", "Creativity"],
    values: ["Neatness", "Perseverance"],
    crossCuttingIssues: ["Entrepreneurship"],
    recommendedAids: ["Sample stitch cards", "Fabric pieces, needles, thread, pins"]
  },
  // ==================== PRIMARY (GRADES 1–7) ====================
  {
    id: "cdc-mat-p1-t1",
    code: "CDC-MAT-1.1",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 1",
    subject: "Mathematics",
    term: "Term 1",
    topic: "Counting, Number Recognition & Place Value (0\u2013100)",
    subTopics: [
      "Counting objects up to 20 and 50 using bottle tops and sticks",
      "Reading and writing numerals 0\u2013100",
      "Comparing sets: more than, fewer than, equal to"
    ],
    specificOutcomes: [
      "Count real objects accurately from 1 to 50",
      "Write numerals 0 to 100 in order",
      "Compare two groups of objects using mathematical language"
    ],
    competences: ["Early Numeracy", "Communication", "Sorting & Classification"],
    values: ["Curiosity", "Cooperation"],
    crossCuttingIssues: ["Inclusive Play"],
    recommendedAids: ["Bottle tops", "Counting sticks", "Number flashcards"]
  },
  {
    id: "cdc-mat-p3-t2",
    code: "CDC-MAT-3.2",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 3",
    subject: "Mathematics",
    term: "Term 2",
    topic: "Addition, Subtraction & Zambian Money (Ngwee & Kwacha)",
    subTopics: [
      "Addition and subtraction of 3-digit numbers with regrouping",
      "Identifying Zambian coins and notes (K1, K2, K5, K10, K20, K50)",
      "Giving correct change in simple classroom shop role-play"
    ],
    specificOutcomes: [
      "Add and subtract whole numbers up to 999 accurately",
      "Recognise and combine Zambian Kwacha notes and coins",
      "Calculate change from K20 and K50 in shopping role-play"
    ],
    competences: ["Numeracy", "Financial Literacy", "Problem Solving"],
    values: ["Honesty", "Accuracy"],
    crossCuttingIssues: ["Financial Education"],
    recommendedAids: ["Mock ZMW notes & coins", "Empty grocery boxes", "Abacus"]
  },
  {
    id: "cdc-mat-p5-t2",
    code: "CDC-MAT-5.3",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 5",
    subject: "Mathematics",
    term: "Term 2",
    topic: "Measurement: Perimeter, Area, Mass and Time",
    subTopics: [
      "Calculating perimeter and area of rectangles and squares",
      "Measuring mass in grams and kilograms (maize meal bags)",
      "Reading 12-hour and 24-hour clocks and bus timetables"
    ],
    specificOutcomes: [
      "Compute perimeter and area of classroom and garden plots",
      "Convert between grams and kilograms accurately",
      "Calculate elapsed time for local travel schedules"
    ],
    competences: ["Spatial Reasoning", "Practical Measurement", "Numeracy"],
    values: ["Accuracy", "Punctuality"],
    crossCuttingIssues: ["Entrepreneurship", "Agricultural Planning"],
    recommendedAids: ["Metre ruler", "Empty 1kg/2kg packages", "Cardboard clock face"]
  },
  {
    id: "cdc-mat-p6-t1",
    code: "CDC-MAT-6.4",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 6",
    subject: "Mathematics",
    term: "Term 1",
    topic: "Fractions, Decimals and Percentages in Everyday Trade",
    subTopics: [
      "Converting between fractions, decimals, and percentages",
      "Calculating percentage discounts and profit in Kwacha (ZMW)",
      "Solving real-life word problems involving market budgets"
    ],
    specificOutcomes: [
      "Convert common fractions to decimals and percentages accurately",
      "Compute percentage profit, loss, and discount in ZMW transactions",
      "Apply percentages to solve household budgeting problems"
    ],
    competences: ["Numeracy & Problem Solving", "Financial Literacy", "Entrepreneurship"],
    values: ["Honesty in trade", "Precision", "Resourcefulness"],
    crossCuttingIssues: ["Financial Education", "Entrepreneurship"],
    recommendedAids: ["Fraction strips cut from manila paper", "Mock ZMW price tags", "Chalkboard number line"]
  },
  {
    id: "cdc-mat-p7-t3",
    code: "CDC-MAT-7.5",
    framework: "OBC",
    level: "Primary",
    grade: "Grade 7 (ECZ Primary)",
    subject: "Mathematics",
    term: "Term 3",
    topic: "Ratios, Proportions, Data Handling & ECZ Revision",
    subTopics: [
      "Sharing quantities in given ratios (ZMW & harvests)",
      "Interpreting bar charts, pie charts, and line graphs",
      "ECZ Grade 7 Composite problem-solving drills"
    ],
    specificOutcomes: [
      "Divide quantities in given ratios accurately",
      "Extract statistical information from bar and pie charts",
      "Solve multi-step ECZ-style arithmetic questions under timed conditions"
    ],
    competences: ["Data Literacy", "Analytical Thinking", "Exam Readiness"],
    values: ["Fairness", "Perseverance"],
    crossCuttingIssues: ["Financial Literacy"],
    recommendedAids: ["Chart paper graphs", "ECZ Grade 7 past papers"]
  },
  {
    id: "cdc-eng-p2-t1",
    code: "CDC-ENG-2.1",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 2",
    subject: "English Language",
    term: "Term 1",
    topic: "Phonics, Sight Words & Simple Classroom Sentences",
    subTopics: [
      "Blending consonant-vowel-consonant (CVC) words and digraphs",
      "Reading short picture stories aloud with expression",
      "Writing simple sentences using capital letters and full stops"
    ],
    specificOutcomes: [
      "Blend and segment common English phonics sounds accurately",
      "Read short graded sentences fluently",
      "Construct simple sentences describing family and school objects"
    ],
    competences: ["Early Literacy", "Listening & Speaking", "Confidence"],
    values: ["Politeness", "Patience"],
    crossCuttingIssues: ["Reading Culture"],
    recommendedAids: ["Phonics letter cards", "Picture wall charts", "Storybooks"]
  },
  {
    id: "cdc-eng-p5-t1",
    code: "CDC-ENG-5.2",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 5",
    subject: "English Language",
    term: "Term 1",
    topic: "Parts of Speech, Tenses & Guided Paragraph Writing",
    subTopics: [
      "Nouns, pronouns, adjectives, and regular/irregular verbs",
      "Simple present, past, and future tenses",
      "Writing a coherent 2-paragraph narrative about daily life"
    ],
    specificOutcomes: [
      "Identify and use parts of speech correctly in sentences",
      "Rewrite sentences accurately across past, present, and future tenses",
      "Write a well-punctuated paragraph on a familiar Zambian event"
    ],
    competences: ["Communication", "Literacy", "Creative Expression"],
    values: ["Clarity", "Respect"],
    crossCuttingIssues: ["Child Rights", "Environmental Care"],
    recommendedAids: ["Grammar pocket chart", "Sentence strips", "Chalkboard"]
  },
  {
    id: "cdc-eng-p7-t2",
    code: "CDC-ENG-7.1",
    framework: "OBC",
    level: "Primary",
    grade: "Grade 7 (ECZ Primary)",
    subject: "English Language",
    term: "Term 2",
    topic: "Comprehension, Summary and Guided Composition",
    subTopics: [
      "Reading for main ideas and contextual vocabulary",
      "Writing formal letters of request or apology",
      "Correct use of tenses and reported speech"
    ],
    specificOutcomes: [
      "Extract key facts and infer word meanings from a passage",
      "Write a well-structured formal letter with appropriate salutation and sign-off",
      "Transform direct speech sentences into reported speech accurately"
    ],
    competences: ["Effective Communication", "Literacy", "Analytical Reading"],
    values: ["Politeness", "Clarity of expression"],
    crossCuttingIssues: ["Child Rights", "Civic Responsibility"],
    recommendedAids: ["ECZ Grade 7 past paper passages", "Formal letter layout chart", "Flashcards"]
  },
  {
    id: "cdc-sci-p4-t1",
    code: "CDC-SCI-4.1",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 4",
    subject: "Integrated Science",
    term: "Term 1",
    topic: "Personal Hygiene, Clean Water & Food Groups",
    subTopics: [
      "Handwashing, dental care, and preventing diarrhoeal diseases",
      "Making water safe to drink (boiling and chlorination)",
      "Three Zambian food groups: energy, body-building, protective"
    ],
    specificOutcomes: [
      "Demonstrate proper 6-step handwashing technique",
      "Explain two methods of making drinking water safe at home",
      "Classify local Zambian foods (nshima, beans, rape, groundnuts) by nutrient group"
    ],
    competences: ["Health Literacy", "Practical Life Skills"],
    values: ["Cleanliness", "Self-care"],
    crossCuttingIssues: ["Public Health", "Nutrition"],
    recommendedAids: ["Tippy-tap handwashing station", "Local food samples", "Health posters"]
  },
  {
    id: "cdc-sci-p5-t2",
    code: "CDC-SCI-5.3",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 5",
    subject: "Integrated Science",
    term: "Term 2",
    topic: "Plants, Soil Conservation & Weather Patterns",
    subTopics: [
      "Parts of a flowering plant and seed germination",
      "Types of Zambian soils and preventing soil erosion",
      "Measuring rainfall, wind direction, and temperature"
    ],
    specificOutcomes: [
      "Investigate conditions necessary for bean/maize germination",
      "Identify methods of conserving soil on school slopes",
      "Record daily weather observations using improvised instruments"
    ],
    competences: ["Scientific Observation", "Environmental Stewardship"],
    values: ["Care for nature", "Patience"],
    crossCuttingIssues: ["Climate Change", "Food Security"],
    recommendedAids: ["Bean seeds & damp cotton/soil", "Plastic bottle rain gauge"]
  },
  {
    id: "cdc-sci-p6-t1",
    code: "CDC-SCI-6.2",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 6",
    subject: "Integrated Science",
    term: "Term 1",
    topic: "The Human Body & Circulatory System",
    subTopics: [
      "Composition and functions of blood",
      "Structure and role of the heart and blood vessels",
      "Effects of exercise and healthy lifestyle on circulation"
    ],
    specificOutcomes: [
      "Identify the major components of blood and state their functions",
      "Trace the path of blood through the heart, lungs, and body",
      "Demonstrate how physical activity affects pulse rate"
    ],
    competences: ["Critical Thinking", "Collaboration", "Health Literacy"],
    values: ["Respect for life", "Personal responsibility", "Curiosity"],
    crossCuttingIssues: ["Health & Wellness", "HIV & AIDS Awareness"],
    recommendedAids: ["Annotated heart chart", "Stopwatch/clock", "Locally made stethoscope model"]
  },
  {
    id: "cdc-sci-p7-t3",
    code: "CDC-SCI-7.4",
    framework: "OBC",
    level: "Primary",
    grade: "Grade 7 (ECZ Primary)",
    subject: "Integrated Science",
    term: "Term 3",
    topic: "Energy, Simple Machines & Solar Power in Zambia",
    subTopics: [
      "Forms of energy and renewable vs non-renewable sources",
      "Levers, pulleys, and inclined planes in daily tools",
      "Solar panels and safe use of household electricity"
    ],
    specificOutcomes: [
      "Classify local energy sources used in urban and rural Zambia",
      "Identify the fulcrum, load, and effort in everyday levers (wheelbarrow, hoe)",
      "State safety rules when using electrical appliances"
    ],
    competences: ["Scientific Inquiry", "Environmental Sustainability"],
    values: ["Safety", "Innovation"],
    crossCuttingIssues: ["Renewable Energy", "Climate Change"],
    recommendedAids: ["Simple lever ruler demo", "Small solar torch", "Safety chart"]
  },
  {
    id: "cdc-sst-p4-t1",
    code: "CDC-SST-4.1",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 4",
    subject: "Social Studies",
    term: "Term 1",
    topic: "Our District, Provinces & Zambian National Symbols",
    subTopics: [
      "Locating our district and Zambia\u2019s 10 provinces on a map",
      "Meaning of the National Flag, Coat of Arms, and Anthem",
      "Traditional ceremonies across Zambia (Kuomboka, Nc\u2019wala, Mutomboko)"
    ],
    specificOutcomes: [
      "Name all 10 provinces of Zambia and their provincial capitals",
      "Explain the meaning of each colour and symbol on the Zambian flag",
      "Appreciate cultural diversity through Zambia\u2019s traditional ceremonies"
    ],
    competences: ["Citizenship", "Cultural Identity", "Map Literacy"],
    values: ["Patriotism", "Unity in diversity"],
    crossCuttingIssues: ["National Heritage"],
    recommendedAids: ["Map of Zambia", "National Flag & Coat of Arms poster"]
  },
  {
    id: "cdc-sst-p7-t1",
    code: "CDC-SST-7.3",
    framework: "OBC",
    level: "Primary",
    grade: "Grade 7 (ECZ Primary)",
    subject: "Social Studies",
    term: "Term 1",
    topic: "Governance, Transport and Economic Activities in Zambia",
    subTopics: [
      "Arms of Government in Zambia (Executive, Legislature, Judiciary)",
      "Major railway and road corridors (TAZARA, Great North Road)",
      "Copper mining and sustainable agriculture in Zambia"
    ],
    specificOutcomes: [
      "Describe the roles of the Executive, Legislature, and Judiciary",
      "Locate major transport routes and mining towns on a map of Zambia",
      "Explain the importance of diversifying Zambia\u2019s economy beyond copper"
    ],
    competences: ["Citizenship", "Spatial Thinking", "Critical Thinking"],
    values: ["Patriotism", "Integrity", "Environmental Stewardship"],
    crossCuttingIssues: ["Governance & Anti-Corruption", "Climate Change"],
    recommendedAids: ["Wall map of Zambia", "Newspaper clippings on Parliament", "Chalkboard sketch map"]
  },
  {
    id: "cdc-zlang-p5-t1",
    code: "CDC-ZML-5.1",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 5",
    subject: "Icibemba",
    term: "Term 1",
    topic: "Standard Orthography, Proverbs & Oral Storytelling",
    subTopics: [
      "Word division and standard Zambian orthography rules",
      "Interpreting traditional proverbs (insoselo / miyambo)",
      "Retelling community folktales with moral lessons"
    ],
    specificOutcomes: [
      "Write words and sentences following official MoE orthography",
      "Explain the moral meaning of 5 common Zambian proverbs",
      "Deliver a short oral story clearly in the local language"
    ],
    competences: ["Bilingual Literacy", "Cultural Heritage", "Communication"],
    values: ["Respect for elders", "Cultural pride"],
    crossCuttingIssues: ["Cultural Preservation"],
    recommendedAids: ["MoE Zambian Language reader", "Proverb flashcards"]
  },
  {
    id: "cdc-exp-p4-t2",
    code: "CDC-EXP-4.2",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 4",
    subject: "Expressive Arts",
    term: "Term 2",
    topic: "Drawing, Clay Modelling & Traditional Zambian Rhythm",
    subTopics: [
      "Observational drawing using shading and proportion",
      "Shaping clay pots and weaving paper/reed mats",
      "Clapping rhythmic patterns and performing traditional folk songs"
    ],
    specificOutcomes: [
      "Draw and shade common household objects accurately",
      "Mould a simple functional clay vessel using coiling technique",
      "Perform a coordinated traditional song and rhythm in groups"
    ],
    competences: ["Creativity", "Fine Motor Skills", "Collaboration"],
    values: ["Appreciation of art", "Teamwork"],
    crossCuttingIssues: ["Creative Entrepreneurship"],
    recommendedAids: ["Local clay", "Charcoal pencils", "Drums / improvised shakers"]
  },
  {
    id: "cdc-tech-p6-t2",
    code: "CDC-TEC-6.2",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 6",
    subject: "Technology Studies",
    term: "Term 2",
    topic: "Workshop Safety, Isometric Sketching & Basic Structures",
    subTopics: [
      "Safe handling of saws, hammers, and measuring rules",
      "Drawing simple 3D isometric blocks on grid paper",
      "Constructing sturdy bridges using cardboard and wood strips"
    ],
    specificOutcomes: [
      "Demonstrate safe workshop habits and tool storage",
      "Produce neat freehand and ruled isometric sketches",
      "Build and test a model structure for load stability"
    ],
    competences: ["Design Thinking", "Practical Craftsmanship"],
    values: ["Safety consciousness", "Precision"],
    crossCuttingIssues: ["Entrepreneurship", "Safety"],
    recommendedAids: ["Ruler, set square, cardboard strips", "Tool safety poster"]
  },
  {
    id: "cdc-he-p6-t1",
    code: "CDC-HEC-6.1",
    framework: "CBC",
    level: "Primary",
    grade: "Grade 6",
    subject: "Home Economics",
    term: "Term 1",
    topic: "Nutritious Meal Planning & Kitchen Hygiene",
    subTopics: [
      "Planning balanced meals with locally available Zambian foods",
      "Safe food storage and preventing cross-contamination",
      "Basic sewing stitches and repairing school uniforms"
    ],
    specificOutcomes: [
      "Design a 1-day balanced menu for a school-aged child using local foods",
      "Practice hygienic food preparation and kitchen waste disposal",
      "Demonstrate running stitch, backstitch, and button attachment"
    ],
    competences: ["Life Skills", "Health & Nutrition", "Resourcefulness"],
    values: ["Cleanliness", "Thriftiness"],
    crossCuttingIssues: ["Food Security", "Health"],
    recommendedAids: ["Local food charts", "Needle, thread, cloth scraps"]
  },
  // ==================== JUNIOR SECONDARY (GRADES 8–9 / FORMS 1–2) ====================
  {
    id: "cdc-mat-f1-t1",
    code: "CDC-MAT-8.1",
    framework: "CBC",
    level: "Junior Secondary",
    grade: "Form 1 / Grade 8",
    subject: "Mathematics",
    term: "Term 1",
    topic: "Sets, Integers & Number Bases",
    subTopics: [
      "Set notation, union, intersection, and Venn diagrams",
      "Operations with directed numbers (positive and negative integers)",
      "Converting between Base 10 and Base 2 / Base 5"
    ],
    specificOutcomes: [
      "Represent two-set relationships accurately using Venn diagrams",
      "Add, subtract, multiply, and divide negative and positive integers",
      "Convert numbers between denary and binary systems"
    ],
    competences: ["Logical Reasoning", "Abstract Thinking"],
    values: ["Precision", "Orderliness"],
    crossCuttingIssues: ["Computing Foundations"],
    recommendedAids: ["Venn diagram chalkboard templates", "Number line strips"]
  },
  {
    id: "cdc-mat-f2-t2",
    code: "CDC-MAT-9.3",
    framework: "CBC",
    level: "Junior Secondary",
    grade: "Form 2 / Grade 9 (ECZ Junior)",
    subject: "Mathematics",
    term: "Term 2",
    topic: "Linear Equations, Inequalities and Social Arithmetic",
    subTopics: [
      "Solving linear equations in one variable",
      "Simple and compound interest in ZMW banking",
      "Interpreting electricity (ZESCO) and water utility bills"
    ],
    specificOutcomes: [
      "Solve linear equations and represent inequalities on a number line",
      "Calculate simple interest, hire purchase, and commission in Kwacha",
      "Interpret tiered ZESCO tariff calculations for a household budget"
    ],
    competences: ["Quantitative Reasoning", "Financial Literacy", "Digital & Data Literacy"],
    values: ["Accountability", "Logical persistence"],
    crossCuttingIssues: ["Financial Education", "Energy Conservation"],
    recommendedAids: ["Sample ZESCO prepaid receipt", "Graph chalkboard", "Worked ECZ Grade 9 examples"]
  },
  {
    id: "cdc-mat-f2-t3",
    code: "CDC-MAT-9.5",
    framework: "OBC",
    level: "Junior Secondary",
    grade: "Form 2 / Grade 9 (ECZ Junior)",
    subject: "Mathematics",
    term: "Term 3",
    topic: "Pythagoras Theorem, Mensuration & Matrices",
    subTopics: [
      "Applying Pythagoras theorem to right-angled triangles",
      "Surface area and volume of cylinders and triangular prisms",
      "Addition, subtraction, and scalar multiplication of 2\xD72 matrices"
    ],
    specificOutcomes: [
      "Find unknown sides in right-angled triangles using Pythagoras theorem",
      "Calculate total surface area and volume of cylindrical water tanks",
      "Perform basic operations on 2\xD72 matrices"
    ],
    competences: ["Geometric Reasoning", "Exam Readiness"],
    values: ["Accuracy", "Persistence"],
    crossCuttingIssues: ["Engineering & Construction"],
    recommendedAids: ["Cylindrical tin models", "Set squares", "ECZ Grade 9 Paper 2 drills"]
  },
  {
    id: "cdc-sci-f2-t1",
    code: "CDC-ISC-9.1",
    framework: "CBC",
    level: "Junior Secondary",
    grade: "Form 2 / Grade 9 (ECZ Junior)",
    subject: "Integrated Science",
    term: "Term 1",
    topic: "Acids, Bases, Salts and Water Conservation",
    subTopics: [
      "Properties of acids and bases using local indicators",
      "Neutralisation reactions in agriculture and health",
      "Purification and conservation of domestic water in Zambia"
    ],
    specificOutcomes: [
      "Classify household substances as acidic, basic, or neutral using hibiscus/litmus indicator",
      "Explain how agricultural lime neutralises acidic soils on Zambian farms",
      "Design a simple sand-and-charcoal water filtration column"
    ],
    competences: ["Scientific Inquiry", "Environmental Sustainability", "Practical Innovation"],
    values: ["Care for the environment", "Safety consciousness"],
    crossCuttingIssues: ["Climate Change & Water Security", "Public Health"],
    recommendedAids: ["Hibiscus flower extract indicator", "Lemon juice, wood ash solution, vinegar", "Cut plastic bottles, sand, charcoal"]
  },
  {
    id: "cdc-sci-f1-t2",
    code: "CDC-ISC-8.3",
    framework: "CBC",
    level: "Junior Secondary",
    grade: "Form 1 / Grade 8",
    subject: "Integrated Science",
    term: "Term 2",
    topic: "Cells, Mixtures & Separation Techniques",
    subTopics: [
      "Plant and animal cell structures and basic microscope care",
      "Filtration, evaporation, simple distillation, and chromatography",
      "Physical vs chemical changes in everyday cooking and rusting"
    ],
    specificOutcomes: [
      "Compare basic structures of plant and animal cells",
      "Select suitable separation methods for mixtures (salt-sand, ink dyes)",
      "Distinguish between reversible physical changes and chemical changes"
    ],
    competences: ["Experimental Design", "Analytical Observation"],
    values: ["Curiosity", "Lab safety"],
    crossCuttingIssues: ["Clean Water & Sanitation"],
    recommendedAids: ["Chalk dust & salt mixture", "Filter paper / clean cloth", "Hibiscus ink strips"]
  },
  {
    id: "cdc-eng-f2-t1",
    code: "CDC-ENG-9.1",
    framework: "OBC",
    level: "Junior Secondary",
    grade: "Form 2 / Grade 9 (ECZ Junior)",
    subject: "English Language",
    term: "Term 1",
    topic: "Summary Writing, Transformations & Report Composition",
    subTopics: [
      "Extracting relevant points for 100-word ECZ summary tasks",
      "Sentence transformations (active/passive, conditionals, relative clauses)",
      "Writing school reports, notices, and formal letters"
    ],
    specificOutcomes: [
      "Draft concise, accurate summaries within strict word counts",
      "Transform sentences without altering original meaning",
      "Write formal reports following ECZ Grade 9 Paper 1 conventions"
    ],
    competences: ["Academic Literacy", "Precise Communication"],
    values: ["Objectivity", "Clarity"],
    crossCuttingIssues: ["Media Literacy"],
    recommendedAids: ["ECZ Grade 9 past papers", "Sample school report template"]
  },
  {
    id: "cdc-sst-f2-t2",
    code: "CDC-SST-9.2",
    framework: "OBC",
    level: "Junior Secondary",
    grade: "Form 2 / Grade 9 (ECZ Junior)",
    subject: "Social Studies",
    term: "Term 2",
    topic: "Pre-Colonial Kingdoms, Independence & Regional Cooperation",
    subTopics: [
      "Bemba, Lozi, Lunda, and Chewa kingdoms and trade",
      "Nationalist struggle and Zambia\u2019s 1964 Independence",
      "Zambia\u2019s role in SADC, COMESA, and the African Union"
    ],
    specificOutcomes: [
      "Compare political and economic organisation of pre-colonial Zambian kingdoms",
      "Trace key milestones from the Federation to October 24, 1964",
      "Explain benefits of Zambia\u2019s membership in SADC and COMESA"
    ],
    competences: ["Historical Inquiry", "Citizenship", "Regional Awareness"],
    values: ["Patriotism", "Regional solidarity"],
    crossCuttingIssues: ["Peace & Governance"],
    recommendedAids: ["Historical map of Central Africa", "Timeline poster"]
  },
  {
    id: "cdc-cs-f1-t1",
    code: "CDC-CST-8.2",
    framework: "CBC",
    level: "Junior Secondary",
    grade: "Form 1 / Grade 8",
    subject: "Computer Studies",
    term: "Term 1",
    topic: "Computer Hardware, Productivity Tools & Cyber Safety",
    subTopics: [
      "Input, processing, storage, and output devices",
      "Creating formatted documents and simple budget spreadsheets",
      "Digital citizenship, password hygiene, and mobile money safety"
    ],
    specificOutcomes: [
      "Categorise peripheral devices into input, output, and storage",
      "Apply basic spreadsheet formulas (SUM, AVERAGE) to class marks",
      "Demonstrate safe practices to prevent mobile money and phishing scams"
    ],
    competences: ["Digital Literacy", "Cyber Safety", "Problem Solving"],
    values: ["Ethical technology use", "Responsibility"],
    crossCuttingIssues: ["ICT Integration", "Consumer Protection"],
    recommendedAids: ["Labeled hardware diagram chart", "Offline spreadsheet grid cards", "School computer lab"]
  },
  {
    id: "cdc-bus-f2-t1",
    code: "CDC-BUS-9.2",
    framework: "CBC",
    level: "Junior Secondary",
    grade: "Form 2 / Grade 9 (ECZ Junior)",
    subject: "Business Studies",
    term: "Term 1",
    topic: "Double-Entry Bookkeeping, Cash Books & Entrepreneurship",
    subTopics: [
      "Source documents (receipts, invoices, payment vouchers)",
      "Preparing a Two-Column Cash Book in ZMW",
      "Developing a micro-enterprise business plan"
    ],
    specificOutcomes: [
      "Identify appropriate source documents for cash and credit transactions",
      "Record and balance a two-column cash book in Zambian Kwacha",
      "Outline startup costs and break-even pricing for a school tuck-shop"
    ],
    competences: ["Entrepreneurship", "Financial Record Keeping", "Ethical Business Practice"],
    values: ["Integrity", "Accountability", "Self-reliance"],
    crossCuttingIssues: ["Youth Entrepreneurship", "Financial Inclusion"],
    recommendedAids: ["Sample shop receipts", "Ruled ledger sheets on chalkboard", "ZMW mock currency"]
  },
  {
    id: "cdc-agr-f1-t2",
    code: "CDC-AGR-8.2",
    framework: "CBC",
    level: "Junior Secondary",
    grade: "Form 1 / Grade 8",
    subject: "Agricultural Science",
    term: "Term 2",
    topic: "Vegetable Production, Pests & Poultry Management",
    subTopics: [
      "Preparing nursery beds for rape, tomatoes, and cabbage",
      "Integrated pest and disease control using safe local methods",
      "Housing, feeding, and biosecurity for village and broiler chickens"
    ],
    specificOutcomes: [
      "Establish and manage a school vegetable nursery bed",
      "Identify common garden pests and organic control measures",
      "Design a clean poultry feeding and vaccination schedule"
    ],
    competences: ["Agri-Entrepreneurship", "Practical Husbandry"],
    values: ["Diligence", "Animal welfare"],
    crossCuttingIssues: ["Food Security", "Youth Self-Employment"],
    recommendedAids: ["School garden tools", "Seed packets", "Broiler feed schedule chart"]
  },
  {
    id: "cdc-re-f2-t1",
    code: "CDC-RE-9.1",
    framework: "OBC",
    level: "Junior Secondary",
    grade: "Form 2 / Grade 9 (ECZ Junior)",
    subject: "Religious Education",
    term: "Term 1",
    topic: "Morality, Freedom, Authority & Zambian Traditions",
    subTopics: [
      "Sources of moral values in Christianity, Islam, Hinduism, and Zambian tradition",
      "Responsible use of freedom and respect for legitimate authority",
      "Honesty, forgiveness, and community reconciliation"
    ],
    specificOutcomes: [
      "Compare how different traditions in Zambia teach moral responsibility",
      "Evaluate dilemmas involving peer pressure and personal conscience",
      "Apply principles of reconciliation to everyday school conflicts"
    ],
    competences: ["Ethical Reasoning", "Empathy", "Interfaith Respect"],
    values: ["Integrity", "Tolerance", "Compassion"],
    crossCuttingIssues: ["Peace Education", "Social Cohesion"],
    recommendedAids: ["Case study cards", "Scriptural comparison table"]
  },
  // ==================== SENIOR SECONDARY (GRADES 10–12 / FORMS 3–4) ====================
  {
    id: "cdc-mat-s3-t1",
    code: "CDC-MAT-10.2",
    framework: "CBC",
    level: "Senior Secondary",
    grade: "Form 3 / Grade 10",
    subject: "Mathematics",
    term: "Term 1",
    topic: "Quadratic Equations, Functions & Coordinate Geometry",
    subTopics: [
      "Factorisation, completing the square, and the quadratic formula",
      "Sketching parabolas and finding turning points",
      "Gradient, midpoint, and equation of a straight line"
    ],
    specificOutcomes: [
      "Solve quadratic equations by factorisation and formula to 2 decimal places",
      "Determine the gradient and equation of perpendicular and parallel lines",
      "Interpret maximum/minimum values in quadratic word problems"
    ],
    competences: ["Algebraic Fluency", "Graphical Interpretation"],
    values: ["Logical precision", "Perseverance"],
    crossCuttingIssues: ["Engineering & Economics"],
    recommendedAids: ["Graph board", "ECZ Past Paper 1 & 2 worked sets"]
  },
  {
    id: "cdc-mat-s12-t2",
    code: "CDC-MAT-12.3",
    framework: "OBC",
    level: "Senior Secondary",
    grade: "Grade 12 (ECZ School Cert)",
    subject: "Mathematics",
    term: "Term 2",
    topic: "Trigonometry, Vectors, Earth Geometry & Introduction to Calculus",
    subTopics: [
      "Sine rule, cosine rule, and three-figure bearings",
      "Column vectors and geometric vector proofs",
      "Distances along parallels of latitude and meridians; basic differentiation"
    ],
    specificOutcomes: [
      "Solve triangle and bearing problems using sine and cosine rules",
      "Calculate nautical-mile and kilometre distances on the Earth\u2019s surface",
      "Differentiate polynomial expressions to find gradients and stationary points"
    ],
    competences: ["Advanced Quantitative Reasoning", "ECZ Exam Mastery"],
    values: ["Rigour", "Self-discipline"],
    crossCuttingIssues: ["Navigation & Aviation"],
    recommendedAids: ["Globe / Chalkboard sphere", "ECZ 4024 Syllabus formula sheet"]
  },
  {
    id: "cdc-eng-s12-t1",
    code: "CDC-ENG-12.1",
    framework: "OBC",
    level: "Senior Secondary",
    grade: "Grade 12 (ECZ School Cert)",
    subject: "English Language",
    term: "Term 1",
    topic: "ECZ Paper 1 & 2 Mastery: Situational Writing, Lexis & Summary",
    subTopics: [
      "Writing speeches, reports, articles, and official memoranda",
      "Advanced comprehension inference and contextual vocabulary (Lexis)",
      "Structured note-making and prose summary within 140 words"
    ],
    specificOutcomes: [
      "Produce register-appropriate situational compositions for ECZ Paper 1",
      "Analyse tone, implied meaning, and vocabulary in unseen passages",
      "Synthesise key points into coherent summary prose within word limits"
    ],
    competences: ["Academic Writing", "Critical Reading", "Rhetorical Clarity"],
    values: ["Truthfulness", "Intellectual rigour"],
    crossCuttingIssues: ["Media & Civic Discourse"],
    recommendedAids: ["ECZ English 1121 Examiner Reports", "Model situational essays"]
  },
  {
    id: "cdc-civic-g12-t1",
    code: "CDC-CIV-12.1",
    framework: "OBC",
    level: "Senior Secondary",
    grade: "Grade 12 (ECZ School Cert)",
    subject: "Civic Education",
    term: "Term 1",
    topic: "The Zambian Constitution, Human Rights & Rule of Law",
    subTopics: [
      "Structure and supremacy of the Constitution of Zambia",
      "Bill of Rights and enforcement mechanisms",
      "Role of the Electoral Commission of Zambia (ECZ) and ACC"
    ],
    specificOutcomes: [
      "Analyse the process of constitutional amendment and supremacy",
      "Evaluate how fundamental human rights are protected and limited under law",
      "Discuss citizens\u2019 civic duties in promoting transparent elections"
    ],
    competences: ["Civic Engagement", "Ethical Reasoning", "Critical Debate"],
    values: ["Justice", "Patriotism", "Respect for Human Dignity"],
    crossCuttingIssues: ["Human Rights", "Anti-Corruption", "Gender Equality"],
    recommendedAids: ["Extracts from Constitution of Zambia", "Case study debate cards", "ECZ Paper 2 rubric"]
  },
  {
    id: "cdc-civic-g11-t2",
    code: "CDC-CIV-11.3",
    framework: "CBC",
    level: "Senior Secondary",
    grade: "Form 4 / Grade 11",
    subject: "Civic Education",
    term: "Term 2",
    topic: "Development Planning, Family Law & Gender Equity",
    subTopics: [
      "Zambia\u2019s Eighth National Development Plan (8NDP) and Vision 2030",
      "Intestate Succession Act and protection against GBV",
      "Substance abuse prevention and youth civic participation"
    ],
    specificOutcomes: [
      "Evaluate how national development plans target economic diversification",
      "Explain property inheritance rights under Zambian statutory and customary law",
      "Propose school-level initiatives to combat substance abuse and GBV"
    ],
    competences: ["Policy Literacy", "Legal Awareness", "Advocacy"],
    values: ["Equality", "Compassion", "Responsibility"],
    crossCuttingIssues: ["Gender Equality", "Public Health"],
    recommendedAids: ["Intestate Succession summary chart", "8NDP overview brief"]
  },
  {
    id: "cdc-bio-g11-t2",
    code: "CDC-BIO-11.2",
    framework: "CBC",
    level: "Senior Secondary",
    grade: "Form 4 / Grade 11",
    subject: "Biology",
    term: "Term 2",
    topic: "Photosynthesis, Plant Transport & Soil Fertility",
    subTopics: [
      "Leaf structure and adaptations for photosynthesis",
      "Xylem and phloem transport mechanisms",
      "Mineral nutrition and crop rotation in Zambian farming"
    ],
    specificOutcomes: [
      "Investigate factors necessary for photosynthesis (light, CO2, chlorophyll)",
      "Compare transport of water in xylem with translocation in phloem",
      "Relate nitrogen-fixing legumes (groundnuts/soya) to soil fertility"
    ],
    competences: ["Experimental Design", "Agricultural Application", "Scientific Communication"],
    values: ["Stewardship of land", "Scientific integrity"],
    crossCuttingIssues: ["Food Security", "Climate-Smart Agriculture"],
    recommendedAids: ["Variegated hibiscus leaves", "Iodine solution & methylated spirit", "Local maize and groundnut roots"]
  },
  {
    id: "cdc-bio-g12-t1",
    code: "CDC-BIO-12.1",
    framework: "OBC",
    level: "Senior Secondary",
    grade: "Grade 12 (ECZ School Cert)",
    subject: "Biology",
    term: "Term 1",
    topic: "Homeostasis, Genetics & Ecology of Zambian Ecosystems",
    subTopics: [
      "Blood glucose regulation, osmoregulation, and kidney function",
      "Monohybrid inheritance, blood groups, and sickle-cell anaemia",
      "Food webs, nitrogen cycle, and conservation in Kafue/Luangwa parks"
    ],
    specificOutcomes: [
      "Explain negative feedback in thermoregulation and blood sugar control",
      "Construct genetic diagrams for autosomal and sex-linked traits",
      "Analyse human impacts on Zambian wetland and woodland ecosystems"
    ],
    competences: ["Scientific Reasoning", "Ecological Literacy"],
    values: ["Biodiversity conservation", "Empathy"],
    crossCuttingIssues: ["Climate Change", "Genetic Health"],
    recommendedAids: ["Nephron & kidney model chart", "Punnett square boards", "ECZ 5090 Paper 3 practical notes"]
  },
  {
    id: "cdc-agri-g10-t1",
    code: "CDC-AGR-10.1",
    framework: "CBC",
    level: "Senior Secondary",
    grade: "Form 3 / Grade 10",
    subject: "Agricultural Science",
    term: "Term 1",
    topic: "Conservation Farming & Soil Management",
    subTopics: [
      "Soil profile, texture, and pH testing",
      "Minimum tillage, ripping, and pot-holing techniques",
      "Composting and organic manure preparation"
    ],
    specificOutcomes: [
      "Determine soil texture by feel and sedimentation method",
      "Explain why minimum tillage preserves moisture during dry spells",
      "Design a school garden compost pit using local organic matter"
    ],
    competences: ["Agri-Entrepreneurship", "Climate Resilience", "Hands-on Practical Skills"],
    values: ["Diligence", "Sustainability"],
    crossCuttingIssues: ["Climate Change Adaptation", "Entrepreneurship"],
    recommendedAids: ["Soil samples (sandy, loam, clay)", "Glass jars and water", "School garden plot & hoe"]
  },
  {
    id: "cdc-chem-g12-t2",
    code: "CDC-CHE-12.3",
    framework: "OBC",
    level: "Senior Secondary",
    grade: "Grade 12 (ECZ School Cert)",
    subject: "Chemistry",
    term: "Term 2",
    topic: "Stoichiometry, Mole Concept & Extraction of Copper",
    subTopics: [
      "Molar mass, empirical formula, and reacting masses",
      "Concentration of solutions (mol/dm\xB3) and titration",
      "Froth flotation, smelting, and electrolytic refining of Zambian copper"
    ],
    specificOutcomes: [
      "Calculate reacting masses and volumes of gases at r.t.p.",
      "Perform acid-base titration calculations accurately",
      "Describe the extraction and purification of copper from chalcopyrite in Zambia"
    ],
    competences: ["Quantitative Analysis", "Industrial Chemistry Literacy", "Laboratory Precision"],
    values: ["Accuracy", "Industrial awareness"],
    crossCuttingIssues: ["Environmental Impact of Mining", "Safety in Labs"],
    recommendedAids: ["Periodic table chart", "Copper ore / wire samples", "Burette & pipette demonstration setup"]
  },
  {
    id: "cdc-chem-g10-t1",
    code: "CDC-CHE-10.1",
    framework: "CBC",
    level: "Senior Secondary",
    grade: "Form 3 / Grade 10",
    subject: "Chemistry",
    term: "Term 1",
    topic: "Atomic Structure, Chemical Bonding & Periodic Trends",
    subTopics: [
      "Sub-atomic particles, electron configurations, and isotopes",
      "Ionic, covalent, and metallic bonding structures",
      "Reactivity trends in Group I Alkali Metals and Group VII Halogens"
    ],
    specificOutcomes: [
      "Draw dot-and-cross diagrams for ionic and covalent compounds",
      "Relate bonding structure to melting point and electrical conductivity",
      "Predict displacement reactions among halogens"
    ],
    competences: ["Conceptual Modelling", "Scientific Explanation"],
    values: ["Curiosity", "Lab Safety"],
    crossCuttingIssues: ["Industrial Materials"],
    recommendedAids: ["Periodic Table wall chart", "Bottle-top atomic models"]
  },
  {
    id: "cdc-phy-g11-t1",
    code: "CDC-PHY-11.2",
    framework: "CBC",
    level: "Senior Secondary",
    grade: "Form 4 / Grade 11",
    subject: "Physics",
    term: "Term 1",
    topic: "Mechanics: Motion, Forces, Work, Energy & Power",
    subTopics: [
      "Distance-time and velocity-time graphs",
      "Newton\u2019s laws of motion and friction",
      "Hydroelectric power generation (Kariba & Kafue Gorge)"
    ],
    specificOutcomes: [
      "Calculate acceleration and displacement from velocity-time graphs",
      "Apply F = ma to solve practical force problems",
      "Trace energy conversions in Zambia\u2019s hydroelectric power stations"
    ],
    competences: ["Quantitative Problem Solving", "Engineering Literacy"],
    values: ["Safety", "Precision"],
    crossCuttingIssues: ["Renewable Energy", "Infrastructure"],
    recommendedAids: ["Ticker-tape / stopwatch demo", "Spring balance & wooden blocks", "Kariba Dam energy flow chart"]
  },
  {
    id: "cdc-phy-g12-t2",
    code: "CDC-PHY-12.3",
    framework: "OBC",
    level: "Senior Secondary",
    grade: "Grade 12 (ECZ School Cert)",
    subject: "Physics",
    term: "Term 2",
    topic: "Electricity, Electromagnetism & Nuclear Physics",
    subTopics: [
      "Ohm\u2019s law, series/parallel resistors, and domestic wiring safety",
      "Electromagnetic induction and ZESCO step-up/step-down transformers",
      "Radioactive decay, half-life, and medical/industrial uses"
    ],
    specificOutcomes: [
      "Calculate combined resistance, current, and electrical energy cost in kWh",
      "Explain how transformers reduce power loss in national transmission lines",
      "Compute remaining activity using half-life graphs and equations"
    ],
    competences: ["Analytical Problem Solving", "Safety & Energy Literacy"],
    values: ["Electrical safety", "Accuracy"],
    crossCuttingIssues: ["Energy Efficiency", "Radiation Safety"],
    recommendedAids: ["Circuit kit / 3-pin plug diagram", "Transformer schematic", "ECZ 5054 Past Papers"]
  },
  {
    id: "cdc-geo-g11-t1",
    code: "CDC-GEO-11.1",
    framework: "OBC",
    level: "Senior Secondary",
    grade: "Form 4 / Grade 11",
    subject: "Geography",
    term: "Term 1",
    topic: "Map Reading, Drainage Basins & Climate of Zambia",
    subTopics: [
      "Four- and six-figure grid references and contour interpretation",
      "Zambezi, Kafue, and Luangwa drainage systems",
      "Impact of El Ni\xF1o droughts and seasonal rainfall shifts in Zambia"
    ],
    specificOutcomes: [
      "Determine gradients and cross-sections from 1:50,000 survey maps",
      "Identify major river basins and wetlands (Bangweulu, Kafue Flats)",
      "Evaluate adaptation strategies for rainfall variability in Zambia"
    ],
    competences: ["Spatial Analysis", "Environmental Awareness"],
    values: ["Conservation", "Global citizenship"],
    crossCuttingIssues: ["Climate Change", "Disaster Risk Reduction"],
    recommendedAids: ["1:50,000 Zambian Survey Map extract", "Atlas of Zambia", "String & ruler"]
  },
  {
    id: "cdc-his-g12-t1",
    code: "CDC-HIS-12.1",
    framework: "OBC",
    level: "Senior Secondary",
    grade: "Grade 12 (ECZ School Cert)",
    subject: "History",
    term: "Term 1",
    topic: "Colonial Rule, Federation & Road to Zambian Independence",
    subTopics: [
      "BSAC administration, hut tax, and migrant labour on the Copperbelt",
      "Formation of African Welfare Societies, ANC, and UNIP",
      "Cha-Cha-Cha campaign and the 1964 Independence Constitution"
    ],
    specificOutcomes: [
      "Analyse socio-economic effects of colonial taxation and labour migration",
      "Compare strategies of ANC and UNIP in opposing the Central African Federation",
      "Evaluate key constitutional conferences leading to October 1964"
    ],
    competences: ["Historical Argumentation", "Source Evaluation"],
    values: ["Patriotism", "Sacrifice", "Civic pride"],
    crossCuttingIssues: ["Human Rights", "National Unity"],
    recommendedAids: ["Primary historical speeches", "Chronology wall chart"]
  },
  {
    id: "cdc-cs-g11-t1",
    code: "CDC-CST-11.1",
    framework: "CBC",
    level: "Senior Secondary",
    grade: "Form 4 / Grade 11",
    subject: "Computer Studies",
    term: "Term 1",
    topic: "Algorithms, Flowcharts, Logic Gates & Databases",
    subTopics: [
      "Designing flowcharts and pseudocode with loops and selection",
      "Truth tables for AND, OR, NOT, NAND, and NOR logic gates",
      "Relational database tables, primary keys, and simple SQL queries"
    ],
    specificOutcomes: [
      "Trace and debug pseudocode algorithms using trace tables",
      "Construct truth tables for combined logic gate circuits",
      "Design a normalised student records database table with primary keys"
    ],
    competences: ["Computational Thinking", "Logical Design", "Data Management"],
    values: ["Accuracy", "Ethical data stewardship"],
    crossCuttingIssues: ["Digital Transformation"],
    recommendedAids: ["Logic gate flashcards", "Algorithm trace worksheets"]
  }
];
var SUBJECT_TOPIC_TEMPLATES = {
  Mathematics: [
    {
      topic: "Number Operations, Fractions, Decimals & Percentages",
      subTopics: [
        "Operations with fractions and decimals",
        "Percentage profit, loss, and discounts in ZMW",
        "Ratio, proportion, and rate problems"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Algebraic Expressions, Linear Equations & Inequalities",
      subTopics: [
        "Simplifying algebraic expressions and substitution",
        "Solving linear equations in one variable",
        "Representing inequalities on a number line"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Geometry, Mensuration & Statistics",
      subTopics: [
        "Angles, triangles, and properties of polygons",
        "Perimeter, area, and volume of prisms and cylinders",
        "Mean, median, mode, and interpreting statistical graphs"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ],
  "English Language": [
    {
      topic: "Listening, Speaking & Oral Communication",
      subTopics: [
        "Polite requests, debates, and public speaking",
        "Listening comprehension and note-taking",
        "Pronunciation, stress, and intonation patterns"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Reading Comprehension, Summary & Grammar Structure",
      subTopics: [
        "Skimming, scanning, and contextual vocabulary",
        "Active/passive voice and direct/reported speech",
        "Summary writing within word limits"
      ],
      term: "Term 2",
      framework: "OBC"
    },
    {
      topic: "Functional & Creative Composition Writing",
      subTopics: [
        "Formal letters, reports, and speech writing",
        "Narrative and descriptive essays",
        "Editing punctuation, cohesion, and paragraphing"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ],
  "Integrated Science": [
    {
      topic: "Human Health, Body Systems & Disease Prevention",
      subTopics: [
        "Circulatory and respiratory systems",
        "Balanced nutrition and deficiency diseases",
        "Waterborne diseases and hygiene in the community"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Matter, Acids, Bases & Mixtures",
      subTopics: [
        "States of matter and separation techniques",
        "Acids, bases, and locally made plant indicators",
        "Clean water filtration and conservation"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Energy, Light, Electricity & Conservation",
      subTopics: [
        "Sources of energy and ZESCO safety",
        "Simple series and parallel circuits",
        "Reflection and refraction of light"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ],
  "Social Studies": [
    {
      topic: "Governance, Zambian Constitution & Citizenship",
      subTopics: [
        "Arms of Government in Zambia",
        "National symbols, values, and civic responsibilities",
        "Local councils and community leadership"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Geography, Climate & Natural Resources of Zambia",
      subTopics: [
        "Provinces, rivers, and major landforms of Zambia",
        "Farming, forestry, and wildlife conservation",
        "Transport corridors and regional trade (SADC / COMESA)"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Zambian Heritage, Independence & Economic Diversification",
      subTopics: [
        "Pre-colonial kingdoms and traditional ceremonies",
        "Journey to Zambia\u2019s 1964 Independence",
        "Agriculture, tourism, and mining sustainability"
      ],
      term: "Term 3",
      framework: "OBC"
    }
  ],
  "Civic Education": [
    {
      topic: "Constitution, Human Rights & Rule of Law",
      subTopics: [
        "Supremacy and history of the Zambian Constitution",
        "Fundamental rights and duties of citizens",
        "Anti-corruption institutions (ACC) and electoral integrity"
      ],
      term: "Term 1",
      framework: "OBC"
    },
    {
      topic: "Economic Development, Legal System & Global Issues",
      subTopics: [
        "Family law, children\u2019s rights, and gender equity",
        "Zambia\u2019s national development plans and poverty reduction",
        "Environmental sustainability and peace education"
      ],
      term: "Term 2",
      framework: "OBC"
    },
    {
      topic: "Civil Society, Media & International Organisations",
      subTopics: [
        "Role of NGOs, trade unions, and free media in democracy",
        "Zambia\u2019s participation in UN, AU, and SADC",
        "ECZ Civic Education Paper 1 & 2 essay preparation"
      ],
      term: "Term 3",
      framework: "OBC"
    }
  ],
  Biology: [
    {
      topic: "Cell Structure, Enzymes & Plant Nutrition",
      subTopics: [
        "Plant and animal cell ultrastructure",
        "Diffusion, osmosis, and active transport",
        "Leaf adaptations and photosynthesis experiments"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Human Physiology, Immunity & Genetics",
      subTopics: [
        "Digestion, respiration, and excretion",
        "Blood groups, immunity, and malaria prevention",
        "Monohybrid inheritance and variation"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Ecology, Population Dynamics & Conservation",
      subTopics: [
        "Food chains, energy flow, and nutrient cycles",
        "Human impact on Zambian forests and rivers",
        "ECZ Biology practical food-test & microscopy drills"
      ],
      term: "Term 3",
      framework: "OBC"
    }
  ],
  Chemistry: [
    {
      topic: "Atomic Structure, Bonding & Periodic Table",
      subTopics: [
        "Protons, neutrons, electrons, and isotopes",
        "Ionic, covalent, and metallic bonding",
        "Trends in Group I, VII, and Transition Metals (Copper)"
      ],
      term: "Term 1",
      framework: "OBC"
    },
    {
      topic: "Stoichiometry, Acids/Bases & Industrial Metals",
      subTopics: [
        "Mole calculations and volumetric titration",
        "Preparation of soluble and insoluble salts",
        "Extraction and refining of copper in Zambia"
      ],
      term: "Term 2",
      framework: "OBC"
    },
    {
      topic: "Rates of Reaction, Energetics & Organic Chemistry",
      subTopics: [
        "Factors affecting rate of chemical reactions",
        "Alkanes, alkenes, alcohols, and polymers",
        "Qualitative ion tests for ECZ Paper 3"
      ],
      term: "Term 3",
      framework: "OBC"
    }
  ],
  Physics: [
    {
      topic: "Measurements, Kinematics & Dynamics",
      subTopics: [
        "Vernier calipers, density, and scalar/vector quantities",
        "Velocity-time graphs and equations of motion",
        "Work, energy, power, and Zambian hydroelectricity"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Waves, Optics, Electricity & Magnetism",
      subTopics: [
        "Sound waves and electromagnetic spectrum",
        "Ohm\u2019s law, electrical power, and domestic wiring",
        "Electromagnetic induction and transformers"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Thermal Physics, Electronics & Radioactivity",
      subTopics: [
        "Specific heat capacity and latent heat",
        "Logic gates, diodes, and CRO basics",
        "Nuclear radiation, half-life, and safety precautions"
      ],
      term: "Term 3",
      framework: "OBC"
    }
  ],
  "Agricultural Science": [
    {
      topic: "Soil Science & Conservation Farming",
      subTopics: [
        "Soil composition, texture, and pH management",
        "Minimum tillage and basin/pot-holing methods",
        "Composting and organic fertility management"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Crop & Livestock Production in Zambia",
      subTopics: [
        "Maize, groundnut, and vegetable husbandry",
        "Poultry and goat management and disease control",
        "Farm budgeting and agricultural marketing"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Farm Structures, Agroforestry & Agribusiness",
      subTopics: [
        "Grain storage (cribs/hermetic bags) and water harvesting",
        "Agroforestry and climate resilience",
        "Enterprise gross-margin accounting in ZMW"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ],
  "Computer Studies": [
    {
      topic: "Computer Systems, Software & Productivity",
      subTopics: [
        "Hardware components and operating systems",
        "Word processing and spreadsheet formulas",
        "File management and troubleshooting"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Networking, Algorithms & Cyber Safety",
      subTopics: [
        "LAN/WAN topologies and internet communication",
        "Flowcharts, pseudocode, and basic logic",
        "Data privacy and mobile money fraud prevention"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Databases, Programming & ICT Project",
      subTopics: [
        "Relational tables, forms, and queries",
        "Writing structured code with loops and arrays",
        "Ethical and social impacts of automation"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ],
  "Business Studies": [
    {
      topic: "Commerce, Entrepreneurship & Banking",
      subTopics: [
        "Aids to trade and Zambian retail/wholesale channels",
        "Writing a micro-enterprise business plan",
        "Commercial banks, mobile money, and PACRA registration"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Bookkeeping & Final Accounts",
      subTopics: [
        "Source documents and books of original entry",
        "Two-column and three-column cash books in ZMW",
        "Trial balance and simple trading profit & loss account"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Marketing, Insurance & International Trade",
      subTopics: [
        "Market research and pricing strategies",
        "Principles of insurance and ZRA tax basics",
        "Imports, exports, and balance of trade"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ],
  "Religious Education": [
    {
      topic: "Moral Values, Leadership & Community Service",
      subTopics: [
        "Christian, Zambian traditional, and other perspectives on leadership",
        "Justice, reconciliation, and integrity",
        "Care for the vulnerable in society"
      ],
      term: "Term 1",
      framework: "OBC"
    },
    {
      topic: "Family Life, Work & Decision Making",
      subTopics: [
        "Marriage, family responsibilities, and respect",
        "Dignity of work and leisure",
        "Conscience and moral choices in modern Zambia"
      ],
      term: "Term 2",
      framework: "OBC"
    },
    {
      topic: "Suffering, Hope & Interfaith Dialogue",
      subTopics: [
        "Responses to suffering, illness, and bereavement",
        "Cooperation among religious groups in Zambia",
        "ECZ 2044/2046 structured essay practice"
      ],
      term: "Term 3",
      framework: "OBC"
    }
  ],
  Geography: [
    {
      topic: "Map Work, Weathering & Drainage Systems",
      subTopics: [
        "1:50,000 Zambian topographical map interpretation",
        "River erosion, deposition, and Zambezi/Kafue basins",
        "Climate patterns and rainfall variability"
      ],
      term: "Term 1",
      framework: "OBC"
    },
    {
      topic: "Population, Settlement, Mining & Tourism",
      subTopics: [
        "Urbanisation in Lusaka and Copperbelt towns",
        "Sustainable copper mining and energy resources",
        "Eco-tourism in Victoria Falls and national parks"
      ],
      term: "Term 2",
      framework: "OBC"
    },
    {
      topic: "Agriculture, Forestry & Fieldwork Project",
      subTopics: [
        "Commercial vs smallholder farming in Zambia",
        "Deforestation, charcoal burning, and reforestation",
        "Geographical fieldwork data collection & graphs"
      ],
      term: "Term 3",
      framework: "OBC"
    }
  ],
  History: [
    {
      topic: "Pre-Colonial Kingdoms & Early Societies of Central Africa",
      subTopics: [
        "Iron Age communities and Ingombe Ilede trade",
        "Bemba, Lozi, Lunda, and Chewa political organisation",
        "Long-distance trade routes"
      ],
      term: "Term 1",
      framework: "OBC"
    },
    {
      topic: "Colonial Rule, Federation & Zambian Independence",
      subTopics: [
        "BSAC rule and taxation in Northern Rhodesia",
        "Resistance to the Central African Federation",
        "UNIP, ANC, and the road to October 1964 Independence"
      ],
      term: "Term 2",
      framework: "OBC"
    },
    {
      topic: "Post-Independence Zambia & Southern African Liberation",
      subTopics: [
        "Frontline States and Zambia\u2019s support for regional liberation",
        "One-party state to 1991 multi-party democracy",
        "ECZ History essay structuring and source analysis"
      ],
      term: "Term 3",
      framework: "OBC"
    }
  ],
  "Home Economics": [
    {
      topic: "Food, Nutrition & Meal Planning",
      subTopics: [
        "Balanced diets using locally grown Zambian foods",
        "Food preservation and kitchen hygiene",
        "Meal planning for children and expectant mothers"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Textiles, Clothing & Home Management",
      subTopics: [
        "Basic stitches, seams, and garment repair",
        "Household budgeting and consumer choices",
        "Safety and sanitation in the home"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Laundry, Child Care & Craft Entrepreneurship",
      subTopics: [
        "Stain removal and care of cotton and synthetic fabrics",
        "Immunisation, growth monitoring, and child safety",
        "Costing baked goods and sewn crafts in ZMW"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ],
  "Expressive Arts": [
    {
      topic: "Drawing, Craft & Zambian Cultural Patterns",
      subTopics: [
        "Lines, shading, and perspective drawing",
        "Basketry, clay pottery, and local craft materials",
        "Traditional Zambian rhythms, songs, and dances"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Music Notation, Drama & Physical Movement",
      subTopics: [
        "Solfa notation and composing short school songs",
        "Role-play drama on community health and unity",
        "Athletics, ball games, and warm-up safety"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Poster Design, Tie-Dye & Creative Showcase",
      subTopics: [
        "Lettering and environmental awareness posters",
        "Tie-dye fabric patterns using local dyes",
        "End-of-year school cultural exhibition"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ],
  "Technology Studies": [
    {
      topic: "Design Process, Tools & Basic Structures",
      subTopics: [
        "Workshop safety and hand tool care",
        "Isometric sketching and measuring",
        "Building simple wooden or paper-board models"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Materials, Fasteners & Simple Mechanisms",
      subTopics: [
        "Properties of local timber, metals, and plastics",
        "Joining wood using nails, screws, and PVA glue",
        "Levers, gears, and simple mechanical toys"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Basic Electricity, ICT Typing & Project Making",
      subTopics: [
        "Simple battery-powered buzzer or torch circuit",
        "Keyboarding and creating simple classroom flyers",
        "Finishing and evaluating a practical artifact"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ],
  Icibemba: [
    {
      topic: "Reading Comprehension, Proverbs & Oral Tradition",
      subTopics: [
        "Orthography and standard spelling rules",
        "Zambian proverbs (insoselo / miyambo) and folktales",
        "Formal greetings, dialogue, and cultural etiquette"
      ],
      term: "Term 1",
      framework: "CBC"
    },
    {
      topic: "Grammar, Translation & Composition",
      subTopics: [
        "Noun classes and verb conjugation",
        "Writing friendly and official letters in Zambian languages",
        "Summary and cultural essay writing"
      ],
      term: "Term 2",
      framework: "CBC"
    },
    {
      topic: "Literature, Praise Poetry & Cultural Ceremonies",
      subTopics: [
        "Analysing traditional songs and praise poetry",
        "Translating short notices between English and local language",
        "Descriptive writing on Zambian ceremonies"
      ],
      term: "Term 3",
      framework: "CBC"
    }
  ]
};
var ALL_AVAILABLE_SYLLABUS_UNITS = (() => {
  const merged = [...ZAMBIA_SYLLABUS_BANK];
  let idx = 1;
  for (const [subject, templates] of Object.entries(SUBJECT_TOPIC_TEMPLATES)) {
    for (const tpl of templates) {
      const exists = merged.some(
        (u) => u.subject === subject && u.topic.toLowerCase() === tpl.topic.toLowerCase()
      );
      if (!exists) {
        const level = SUBJECTS_BY_LEVEL.Primary.includes(subject) ? "Primary" : SUBJECTS_BY_LEVEL["Junior Secondary"].includes(subject) ? "Junior Secondary" : "Senior Secondary";
        const grade = level === "Primary" ? "Grade 6" : level === "Junior Secondary" ? "Form 2 / Grade 9 (ECZ Junior)" : "Form 4 / Grade 11";
        merged.push({
          id: `cdc-gen-${idx++}`,
          code: `CDC-${subject.slice(0, 3).toUpperCase()}-${tpl.term.replace("Term ", "T")}`,
          framework: tpl.framework,
          level,
          grade,
          subject,
          term: tpl.term,
          topic: tpl.topic,
          subTopics: tpl.subTopics,
          specificOutcomes: tpl.subTopics.map(
            (sub) => `Explain and apply ${sub.toLowerCase()} in practical classroom and Zambian contexts`
          ),
          competences: ["Critical Thinking", "Communication", "Practical Application"],
          values: ["Responsibility", "Accuracy"],
          crossCuttingIssues: ["Zambian Context", "Life Skills"],
          recommendedAids: ["CDC Syllabus Guide", "Chalkboard charts", "Locally sourced materials"]
        });
      }
    }
  }
  return merged;
})();
var INITIAL_SAVED_DOCUMENTS = [
  {
    id: "sample-lesson-g5-math",
    type: "lesson_plan",
    title: "5.14 - Relations and Mappings (Grade 5)",
    subject: "Mathematics",
    grade: "Grade 5",
    framework: "OBC",
    createdAt: "2026-02-10T08:15:00.000Z",
    updatedAt: "2026-02-10T08:15:00.000Z",
    content: {
      kind: "lesson_plan",
      schoolName: "Kabulonga Girls Secondary School",
      teacherName: "Mutale Mwamba",
      date: "2026-02-12",
      time: "08:00 hrs",
      grade: "Grade 5",
      subject: "Mathematics",
      framework: "OBC",
      durationMinutes: 40,
      noOfPupils: "54 (26 Boys, 28 Girls)",
      topic: "5.14 - RELATIONS AND MAPPINGS",
      subTopic: "One-to-many and many-to-one relations",
      learningOutcomes: [
        '1. Learners should illustrate one-to-many and many-to-one relations using whole numbers up to 100 000, including "is a factor of" and "is a multiple of" relations.'
      ],
      learningObjective: "5.14.1 - Illustrate one-to-many and many-to-one relations.",
      lessonGoal: "By the end of this lesson, learners will correctly classify and illustrate one-to-many and many-to-one relations using arrow diagrams and ordered pairs for whole numbers up to 100 000.",
      rationale: "Relations and mappings help learners see how numbers and real-life things connect \u2014 one mother and her children, many miners and one shaft. This lesson prepares learners for functions and algebra later using explanation, demonstration, think-pair-share, and guided practice.",
      prerequisiteKnowledge: "Learners should already know factors and multiples of whole numbers up to 100 000 and how to read simple arrow diagrams.",
      references: "Grade 5 Mathematics Pupil\u2019s Book (OBC); Grade 5 Mathematics Teacher\u2019s Guide; Ministry of Education Syllabus 5.14.",
      textbookReferences: "Grade 5 Mathematics Pupil\u2019s Book - Relations and Mappings, Pages: 88-93",
      teachingAids: "Chalkboard, chalk, ruler, 3 charts showing arrow diagrams, 15 number cards (2, 3, 4, 6, 8, 12, 24, 36), exercise books.",
      steps: [
        {
          contentStage: "INTRODUCTION",
          durationMinutes: 4,
          teacherActivity: 'Write "Mother \u2192 Chanda, Mutale, Bwalya" on the board and ask: "How many mothers? How many children?" Recap factors and multiples briefly. Write the date and topic: RELATIONS AND MAPPINGS.',
          learnersActivity: "Learners listen, respond to questions, and engage with the introduction.",
          method: "Question & Answer|Discussion"
        },
        {
          contentStage: "ONE-TO-MANY RELATIONS",
          durationMinutes: 10,
          teacherActivity: 'Define one-to-many relation on the board: one element in the domain maps to more than one element in the range. Draw arrow diagrams for "2 \u2192 4, 6, 8, 10" (is a factor of).',
          learnersActivity: "Learners copy the definition and arrow diagrams into exercise books and identify domain and range.",
          method: "Explanation|Demonstration|Question & Answer"
        },
        {
          contentStage: "MANY-TO-ONE RELATIONS",
          durationMinutes: 8,
          teacherActivity: 'Draw "4 \u2192 2, 6 \u2192 2, 8 \u2192 2" (is a multiple of). Give local market example: "Many traders \u2192 one market gate." Ask pairs to share a home example.',
          learnersActivity: 'Learners copy the diagram, discuss in pairs, and share examples such as "many learners \u2192 one class teacher".',
          method: "Discussion|Think-Pair-Share|Guided Practice"
        },
        {
          contentStage: "CLASSIFYING AND ILLUSTRATING",
          durationMinutes: 6,
          teacherActivity: "Write three relations on the board and ask groups of four to label each as one-to-many or many-to-one and draw arrow diagrams.",
          learnersActivity: "Learners work in groups of four, draw arrow diagrams, present one on the board, and check their work.",
          method: "Group Work|Problem-Solving|Peer Learning"
        },
        {
          contentStage: "EXERCISE",
          durationMinutes: 8,
          teacherActivity: "Write 5 practice questions on the board for pupils to solve individually in their exercise books while circulating to mark.",
          learnersActivity: "Pupils complete the exercise individually as instructed, showing all working.",
          method: "Individual Work"
        },
        {
          contentStage: "CONCLUSION",
          durationMinutes: 4,
          teacherActivity: "Ask recap questions distinguishing one-to-many vs many-to-one, summarise arrow direction, and give homework instructions.",
          learnersActivity: "Learners participate in review, summarise key rules, and copy homework.",
          method: "Question & Answer|Discussion"
        }
      ],
      homeworkQuestions: [
        'Draw an arrow diagram for "3 \u2192 3, 6, 9, 12" and state its type.',
        "Give two many-to-one examples from your home or school and draw them.",
        'List the multiples of 5 up to 40 and show whether "5 \u2192 its multiples" is one-to-many or many-to-one.'
      ],
      homeworkInstructions: "Open your homework book. Write today\u2019s date and title. Answer all 3 questions neatly, showing your working. Bring it to the next lesson.",
      homeworkDue: "Next lesson"
    }
  },
  {
    id: "sample-scheme-g4-he",
    type: "scheme",
    title: "Home Economics \u2014 Term 3 Scheme of Work (Grade 4)",
    subject: "Home Economics",
    grade: "Grade 4",
    framework: "CBC",
    createdAt: "2026-01-14T10:00:00.000Z",
    updatedAt: "2026-01-14T10:00:00.000Z",
    content: {
      kind: "scheme",
      schoolName: "Kabulonga Girls Secondary School",
      province: "Lusaka",
      district: "Lusaka",
      teacherName: "Mutale Mwamba",
      tsNumber: "TS-2019-04821",
      subject: "Home Economics",
      grade: "Grade 4",
      framework: "CBC",
      term: "Term 3",
      year: "2026",
      rows: [
        {
          week: 1,
          isMilestoneRow: true,
          milestoneLabel: "REVISION",
          topic: "REVISION",
          subTopic: "",
          specificCompetences: "",
          learningActivities: [],
          expectedStandard: "",
          tlMethods: "",
          tlMaterials: "",
          references: ""
        },
        {
          week: 2,
          topic: "4.8 Sewing",
          subTopic: "4.8.1 Basic sewing skills",
          specificCompetences: "4.8.1.1 Develop the basic sewing skills",
          learningActivities: [
            "Using simple sewing tools",
            "Demonstrating basic sewing skills (threading needle, tying knots, basic stitches)",
            "Designing and making simple projects"
          ],
          expectedStandard: "Basic sewing skills developed accordingly",
          tlMethods: "Demonstration, Guided practice",
          tlMaterials: "Needles, thread, fabric scraps, scissors",
          references: "CBC Module"
        },
        {
          week: 3,
          topic: "4.8 Sewing",
          subTopic: "4.8.1 Basic sewing skills",
          specificCompetences: "4.8.1.1 Develop the basic sewing skills",
          learningActivities: [
            "Practising running, back, and hemming stitches",
            "Designing and stitching a simple pocket or handkerchief"
          ],
          expectedStandard: "Basic sewing skills developed accordingly",
          tlMethods: "Demonstration, Group work",
          tlMaterials: "Fabric samples, needles, thread",
          references: "CBC Module"
        },
        {
          week: 4,
          topic: "4.9 Crafts",
          subTopic: "4.9.1 Knitting",
          specificCompetences: "4.9.1.1 Knit articles",
          learningActivities: [
            "Demonstrating basic knitting stitches",
            "Using knitting needles and yarn to knit articles"
          ],
          expectedStandard: "Articles knitted skillfully",
          tlMethods: "Demonstration, Peer practice",
          tlMaterials: "Knitting needles, wool/yarn",
          references: "CBC Module"
        },
        {
          week: 5,
          isMilestoneRow: true,
          milestoneLabel: "END OF TERM TEST",
          topic: "END OF TERM TEST",
          subTopic: "",
          specificCompetences: "",
          learningActivities: [],
          expectedStandard: "",
          tlMethods: "",
          tlMaterials: "",
          references: ""
        },
        {
          week: 6,
          topic: "4.9 Crafts",
          subTopic: "4.9.2 Crocheting",
          specificCompetences: "4.9.2.1 Crochet articles",
          learningActivities: [
            "Demonstrating crocheting techniques",
            "Crocheting simple articles"
          ],
          expectedStandard: "Articles crocheted skillfully",
          tlMethods: "Demonstration, Guided practice",
          tlMaterials: "Crochet hooks, yarn",
          references: "CBC Module"
        },
        {
          week: 7,
          topic: "4.9 Crafts",
          subTopic: "4.9.2 Crocheting",
          specificCompetences: "4.9.2.1 Crochet articles",
          learningActivities: [
            "Completing crocheted table mats or doilies",
            "Evaluating neatness and tension"
          ],
          expectedStandard: "Articles crocheted skillfully",
          tlMethods: "Individual practice, Exhibition",
          tlMaterials: "Crochet hooks, cotton yarn",
          references: "CBC Module"
        },
        {
          week: 8,
          topic: "4.10 Consumer education",
          subTopic: "4.10.1 Consumer rights and protection",
          specificCompetences: "4.10.1.1 Practise consumer rights and protection",
          learningActivities: [
            "Discussing consumer rights and protection",
            "Analysing factors that influence buying behaviour",
            "Determining how packaging influences selling",
            "Role playing consumer rights"
          ],
          expectedStandard: "Consumer rights and protection practised accordingly",
          tlMethods: "Discussion, Role play",
          tlMaterials: "Sample food packaging, price tags",
          references: "CBC Module"
        },
        {
          week: 9,
          topic: "4.10 Consumer education",
          subTopic: "4.10.1 Consumer rights and protection",
          specificCompetences: "4.10.1.1 Practise consumer rights and protection",
          learningActivities: [
            "Checking expiry dates and quality labels on Zambian goods",
            "Role playing reporting faulty goods"
          ],
          expectedStandard: "Consumer rights and protection practised accordingly",
          tlMethods: "Group work, Case study",
          tlMaterials: "Empty grocery packages, ZABS label chart",
          references: "CBC Module"
        },
        {
          week: 10,
          isMilestoneRow: true,
          milestoneLabel: "REVISION",
          topic: "REVISION",
          subTopic: "",
          specificCompetences: "",
          learningActivities: [],
          expectedStandard: "",
          tlMethods: "",
          tlMaterials: "",
          references: ""
        },
        {
          week: 11,
          isMilestoneRow: true,
          milestoneLabel: "REVISION",
          topic: "REVISION",
          subTopic: "",
          specificCompetences: "",
          learningActivities: [],
          expectedStandard: "",
          tlMethods: "",
          tlMaterials: "",
          references: ""
        },
        {
          week: 12,
          isMilestoneRow: true,
          milestoneLabel: "REVISION",
          topic: "REVISION",
          subTopic: "",
          specificCompetences: "",
          learningActivities: [],
          expectedStandard: "",
          tlMethods: "",
          tlMaterials: "",
          references: ""
        },
        {
          week: 13,
          isMilestoneRow: true,
          milestoneLabel: "END OF TERM TEST",
          topic: "END OF TERM TEST",
          subTopic: "",
          specificCompetences: "",
          learningActivities: [],
          expectedStandard: "",
          tlMethods: "",
          tlMaterials: "",
          references: ""
        }
      ]
    }
  },
  {
    id: "sample-iwp-2026",
    type: "individual_work_plan",
    title: "Individual Work Plan \u2014 2026 Appraisal",
    subject: "All Study Areas",
    grade: "Grade 5",
    framework: "CBC",
    createdAt: "2026-01-08T08:00:00.000Z",
    updatedAt: "2026-01-08T08:00:00.000Z",
    content: {
      kind: "individual_work_plan",
      schoolName: "Kabulonga Girls Secondary School",
      jobHolderName: "Mutale Mwamba",
      workPlanPeriod: "1ST JANUARY 2026 TO 31ST DECEMBER 2026",
      jobTitle: "CLASS TEACHER",
      tsNumber: "TS-2019-04821",
      employeeNumber: "EMP-2019-1142",
      departmentSection: "Primary",
      jobPurpose: "To teach effectively in order to impart relevant knowledge, skills, values and attitudes to learners.",
      grade: "Grade 5",
      subject: "All Study Areas",
      rows: [
        {
          keyResultArea: "PLANNING",
          principalAccountabilities: [
            "To plan appropriate teaching and learning activities.",
            "To organize teaching and learning materials that will ensure smooth delivery of knowledge, skills, attitudes and values to learners."
          ],
          targetsPerformanceStandards: [
            "To prepare 18 schemes of work for my classes for the whole year 2026 (Grade 5).",
            "To prepare 234 Weekly Forecasts for my classes for the whole year 2026 (Grade 5).",
            "To prepare daily lesson plans for my classes for the whole year 2026 (Grade 5)."
          ],
          scheduleOfActivities: [
            "Schemes of work in all study areas once in a term.",
            "Weekly Forecasts every week for a term.",
            "Lesson plans daily in a term.",
            "Organize teaching and learning materials in advance."
          ],
          rating: ""
        },
        {
          keyResultArea: "TEACHING",
          principalAccountabilities: [
            "To teach effectively in order to ensure relevant knowledge, skills, values and attitudes are imparted in learners."
          ],
          targetsPerformanceStandards: [
            "To teach my class daily in all study areas and organize teaching and learning materials in advance.",
            "To deliver all weekly periods as allocated on the school timetable."
          ],
          scheduleOfActivities: [
            "To teach all study areas to all learners.",
            "To choose suitable methods of teaching and also organize suitable teaching and learning materials daily."
          ],
          rating: ""
        },
        {
          keyResultArea: "CLASS MANAGEMENT",
          principalAccountabilities: [
            "To supervise and control all class activities in order to provide a peaceful and conducive teaching and learning environment for all learners."
          ],
          targetsPerformanceStandards: [
            "To help learners choose their class representatives termly, mark the class attendance register daily and give relevant guidance every time."
          ],
          scheduleOfActivities: [
            "Help learners choose their class representatives.",
            "Mark class attendance register.",
            "Supervise and control all class activities."
          ],
          rating: ""
        },
        {
          keyResultArea: "ASSESSMENT",
          principalAccountabilities: [
            "To assess all learners\u2019 performance regularly and also to check teachers\u2019 strengths and weaknesses so that an alternative measure can be employed."
          ],
          targetsPerformanceStandards: [
            "To assess all learners daily, weekly, monthly and termly and also keep a record of work where need be.",
            "To administer and analyse 12 tests across the year 2026 \u2014 monthly and end of term for Grade 5."
          ],
          scheduleOfActivities: [
            "Assess all learners.",
            "To keep record of work.",
            "Analyse end of term results and act on the weaknesses identified."
          ],
          rating: ""
        }
      ],
      supervisorName: "",
      countersigningOfficerName: "Head Teacher"
    }
  }
];

// src/utils/topicSplit.ts
var PART_MARKER = "::part-";
var KEEP_INTACT_PATTERNS = [
  /relations\s+and\s+mappings/i,
  /pros\s+(?:&|and)\s+cons/i,
  /cause\s+(?:&|and)\s+effect/i,
  /teaching\s+(?:&|and)\s+learning/i,
  /supply\s+(?:&|and)\s+demand/i,
  /buying\s+(?:&|and)\s+selling/i,
  /push\s+(?:&|and)\s+pull/i,
  /research\s+(?:&|and)\s+development/i,
  /trial\s+(?:&|and)\s+error/i,
  /true\s*\/\s*false/i,
  /yes\s*\/\s*no/i,
  /rights\s+(?:&|and)\s+responsibilities/i
];
var SHARED_HEAD_ADJECTIVES = /* @__PURE__ */ new Set([
  "functional",
  "creative",
  "formal",
  "informal",
  "crop",
  "livestock",
  "physical",
  "chemical",
  "primary",
  "secondary",
  "plant",
  "animal",
  "basic",
  "advanced",
  "pre-colonial",
  "post-independence",
  "mental",
  "oral",
  "written",
  "spoken"
]);
var STOPWORDS = /* @__PURE__ */ new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "over",
  "under",
  "between",
  "about",
  "basic",
  "simple",
  "everyday",
  "introduction",
  "overview",
  "unit",
  "topic",
  "zambia",
  "zambian",
  "ecz",
  "cdc",
  "paper",
  "mastery",
  "school",
  "level",
  "grade",
  "form",
  "term",
  "modern",
  "local",
  "general",
  "national",
  "traditional",
  "early"
]);
function makeVirtualTopicId(baseId, partIndex) {
  return `${baseId}${PART_MARKER}${partIndex}`;
}
function parseVirtualTopicId(id) {
  const idx = id.lastIndexOf(PART_MARKER);
  if (idx === -1) {
    return { baseId: id, partIndex: null };
  }
  const suffix = id.slice(idx + PART_MARKER.length);
  if (/^\d+$/.test(suffix)) {
    return { baseId: id.slice(0, idx), partIndex: Number(suffix) };
  }
  return { baseId: id, partIndex: null };
}
function splitOutsideParens(input, isSeparator) {
  const parts = [];
  let current = "";
  let depth = 0;
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "(") {
      depth++;
      current += ch;
      i++;
      continue;
    }
    if (ch === ")") {
      if (depth > 0) depth--;
      current += ch;
      i++;
      continue;
    }
    if (depth === 0) {
      const consumeLen = isSeparator(input.slice(i));
      if (consumeLen > 0) {
        const trimmed = current.trim();
        if (trimmed) parts.push(trimmed);
        current = "";
        i += consumeLen;
        continue;
      }
    }
    current += ch;
    i++;
  }
  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
}
function expandSharedHeadPair(raw) {
  const m = raw.match(/^([A-Za-z][A-Za-z-]*)\s*(?:&|\band\b)\s*([A-Za-z][A-Za-z-]*)\s+(.+)$/i);
  if (!m) return null;
  const [, first, second, rest] = m;
  if (!SHARED_HEAD_ADJECTIVES.has(first.toLowerCase())) return null;
  if (!rest.trim()) return null;
  const wordCount = rest.trim().split(/\s+/).length;
  if (wordCount > 4) return null;
  if (/^(?:of|in|for|and|to|with|on)\b/i.test(rest.trim())) return null;
  return [`${first.trim()} ${rest.trim()}`, `${second.trim()} ${rest.trim()}`];
}
function cleanPart(part) {
  return part.replace(/^[-–•;:,/\s]+/, "").replace(/[-–•;:,/\s]+$/, "").replace(/\s{2,}/g, " ").trim();
}
function isProtectedSingleUnit(text) {
  const low = text.trim().toLowerCase();
  return KEEP_INTACT_PATTERNS.some((re) => re.test(low));
}
function splitTopicTitle(rawTitle) {
  const trimmed = rawTitle.trim();
  if (!trimmed) return [];
  let prefix = "";
  let body = trimmed;
  const colonIdx = (() => {
    let depth = 0;
    for (let i = 0; i < trimmed.length; i++) {
      if (trimmed[i] === "(") depth++;
      else if (trimmed[i] === ")" && depth > 0) depth--;
      else if (trimmed[i] === ":" && depth === 0) return i;
    }
    return -1;
  })();
  if (colonIdx > 0 && colonIdx < trimmed.length - 1) {
    const candidatePrefix = trimmed.slice(0, colonIdx).trim();
    const candidateBody = trimmed.slice(colonIdx + 1).trim();
    if (/[,;&/]|\band\b/i.test(candidateBody)) {
      prefix = candidatePrefix;
      body = candidateBody;
    }
  }
  const bodyNoCode = body.replace(/^\d+(?:\.\d+)*\s*[-–:.]?\s*/, "").trim();
  if (isProtectedSingleUnit(bodyNoCode) && !/[,;/]/.test(bodyNoCode)) {
    return [trimmed];
  }
  const SENTINEL = "__NUM_AMP__";
  const protectedBody = body.replace(/(\b\d+\s*)&(\s*\d+\b)/g, `$1${SENTINEL}$2`);
  const hasListDelimiter = /[,;&/]|\s+and\s+/i.test(
    protectedBody.replace(/\([^)]*\)/g, "")
    // ignore delimiters inside parentheses
  );
  if (!hasListDelimiter) {
    return [trimmed];
  }
  if (!/[,;/]/.test(protectedBody.replace(/\([^)]*\)/g, ""))) {
    const shared = expandSharedHeadPair(protectedBody);
    if (shared && shared.length > 1) {
      return shared.map((p) => {
        const restored = cleanPart(p.replaceAll(SENTINEL, "&"));
        return prefix ? `${prefix}: ${restored}` : restored;
      });
    }
  }
  const rawParts = splitOutsideParens(protectedBody, (rest) => {
    const mCommaAnd = rest.match(/^\s*,\s*(?:and\b|&)\s+/i);
    if (mCommaAnd) return mCommaAnd[0].length;
    const mComma = rest.match(/^\s*,\s*/);
    if (mComma) return mComma[0].length;
    const mSemi = rest.match(/^\s*;\s*/);
    if (mSemi) return mSemi[0].length;
    const mAmp = rest.match(/^\s*&\s*/);
    if (mAmp) return mAmp[0].length;
    const mAnd = rest.match(/^\s+and\s+/i);
    if (mAnd) return mAnd[0].length;
    const mSlash = rest.match(/^\s*\/\s*/);
    if (mSlash) return mSlash[0].length;
    return 0;
  });
  const expanded = [];
  for (const part of rawParts) {
    const restored = cleanPart(part.replaceAll(SENTINEL, "&"));
    if (!restored) continue;
    if (/^(?:and|or|of|in|the)$/i.test(restored)) continue;
    expanded.push(restored);
  }
  if (expanded.length <= 1) {
    return [trimmed];
  }
  const finalParts = expanded.map((item) => prefix ? `${prefix}: ${item}` : item);
  if (finalParts.some((p) => p.length < 2)) {
    return [trimmed];
  }
  return finalParts;
}
function stemToken(word) {
  const w = word.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (w.length <= 3) return w;
  if (w.endsWith("ies") && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith("ing") && w.length > 5) return w.slice(0, -3);
  if (w.endsWith("ation") && w.length > 6) return w.slice(0, -5);
  if (w.endsWith("ions") && w.length > 5) return w.slice(0, -4);
  if (w.endsWith("ion") && w.length > 4) return w.slice(0, -3);
  if (w.endsWith("es") && w.length > 4) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) return w.slice(0, -1);
  return w;
}
function tokenizeKeywords(text) {
  const raw = text.toLowerCase().replace(/^\d+(?:\.\d+)*\s*[-–:.]?\s*/, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  return Array.from(new Set(raw.map(stemToken).filter((w) => w.length >= 2)));
}
function splitTopicWithSubtopics(topicTitle, subtopics) {
  const titles = splitTopicTitle(topicTitle);
  if (titles.length <= 1) {
    return [
      {
        title: titles[0] ?? topicTitle.trim(),
        partIndex: 0,
        isSplit: false,
        subtopics
      }
    ];
  }
  const partKeywords = titles.map((t) => {
    const colonIdx = t.indexOf(":");
    const focus = colonIdx !== -1 ? t.slice(colonIdx + 1) : t;
    return tokenizeKeywords(focus);
  });
  const buckets = titles.map(() => []);
  for (const sub of subtopics) {
    const subLower = sub.title.toLowerCase();
    const subTokens = new Set(tokenizeKeywords(sub.title));
    let bestScore = 0;
    const scores = partKeywords.map((kws) => {
      let score = 0;
      for (const kw of kws) {
        if (subTokens.has(kw)) {
          score += 3;
        } else if (kw.length >= 4 && subLower.includes(kw)) {
          score += 2;
        } else {
          for (const st of subTokens) {
            if (st.length >= 4 && kw.length >= 4) {
              const minLen = Math.min(st.length, kw.length, 5);
              if (st.slice(0, minLen) === kw.slice(0, minLen)) {
                score += 1;
                break;
              }
            }
          }
        }
      }
      if (score > bestScore) bestScore = score;
      return score;
    });
    if (bestScore > 0) {
      for (let i = 0; i < scores.length; i++) {
        if (scores[i] === bestScore) {
          buckets[i].push(sub);
        }
      }
    }
  }
  return titles.map((title, idx) => ({
    title,
    partIndex: idx,
    isSplit: true,
    subtopics: buckets[idx].length > 0 ? buckets[idx] : subtopics
  }));
}

// src/utils/gradeNormalize.ts
function normalizeGradeLabel(raw) {
  const clean = String(raw ?? "").trim();
  if (!clean) return null;
  const low = clean.toLowerCase().replace(/\s+/g, " ");
  const exact = ZAMBIAN_GRADES.find((g) => g.label.toLowerCase() === low);
  if (exact) return exact.label;
  if (/\b(?:ece|early childhood|pre[- ]?school|nursery|baby class|middle class|reception)\b/.test(low)) {
    return "ECE (3\u20135 Years)";
  }
  const formMatch = low.match(/\bform\s*(?:one|1|two|2|three|3|four|4|five|5|six|6)\b/);
  if (formMatch) {
    const wordMap = {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6
    };
    const rawNum = formMatch[0].replace(/^form\s*/i, "");
    const num = wordMap[rawNum] ?? Number(rawNum);
    const found = ZAMBIAN_GRADES.find(
      (g) => g.label.toLowerCase().startsWith(`form ${num}`)
    );
    if (found) return found.label;
  }
  const gradeMatch = low.match(/\b(?:grade|gr\.?|std\.?|g)\s*(\d{1,2})\b/);
  if (gradeMatch) {
    const num = Number(gradeMatch[1]);
    if (num >= 1 && num <= 12) {
      const found = ZAMBIAN_GRADES.find((g) => {
        const m = g.label.toLowerCase().match(/grade\s*(\d{1,2})/);
        return m && Number(m[1]) === num;
      });
      if (found) return found.label;
    }
  }
  return null;
}
function gradesMatch(a, b) {
  const cleanA = String(a ?? "").trim();
  const cleanB = String(b ?? "").trim();
  if (!cleanA || !cleanB) return false;
  if (cleanA.toLowerCase() === cleanB.toLowerCase()) return true;
  const normA = normalizeGradeLabel(cleanA);
  const normB = normalizeGradeLabel(cleanB);
  if (normA && normB) return normA === normB;
  return false;
}

// server/curriculumDb.ts
var DATA_DIR2 = path4.resolve(APP_ROOT, "data");
var DB_PATH = path4.join(DATA_DIR2, "curriculum-db.json");
var SEED_PATH = path4.join(DATA_DIR2, "curriculum-seed.json");
var ADMIN_AUTH_PATH = path4.join(DATA_DIR2, "admin-auth.json");
var UPLOAD_DIR = path4.resolve(APP_ROOT, "uploads", "curriculum");
var SESSION_TTL_MS2 = 12 * 60 * 60 * 1e3;
var sessions = /* @__PURE__ */ new Map();
function ensureDirs() {
  try {
    fs3.mkdirSync(DATA_DIR2, { recursive: true });
  } catch (err) {
    console.warn("Warning: could not create curriculum data directory:", err);
  }
  try {
    fs3.mkdirSync(UPLOAD_DIR, { recursive: true });
  } catch (err) {
    console.warn("Warning: could not create curriculum uploads directory:", err);
  }
}
function atomicWriteJson(targetPath, data) {
  try {
    ensureDirs();
    const tmpPath = `${targetPath}.${crypto4.randomBytes(6).toString("hex")}.tmp`;
    fs3.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
    fs3.renameSync(tmpPath, targetPath);
  } catch (err) {
    console.error(`Warning: could not write ${path4.basename(targetPath)}:`, err);
  }
}
function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
}
function normalizeTitle(value) {
  return value.toLowerCase().replace(/^\d+(?:\.\d+)*\s*[-–:.]?\s*/, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
function normalizeCode(value) {
  return value.toLowerCase().replace(/[^a-z0-9.]/g, "").trim();
}
function compareTopicCode(a, b) {
  const pa = a.topicCode.split(".").map((n) => parseInt(n, 10));
  const pb = b.topicCode.split(".").map((n) => parseInt(n, 10));
  const maxLen = Math.max(pa.length, pb.length);
  for (let i = 0; i < maxLen; i++) {
    const va = Number.isFinite(pa[i]) ? pa[i] : Number.NaN;
    const vb = Number.isFinite(pb[i]) ? pb[i] : Number.NaN;
    if (Number.isFinite(va) && Number.isFinite(vb) && va !== vb) {
      return va - vb;
    }
    if (Number.isFinite(va) && !Number.isFinite(vb)) return -1;
    if (!Number.isFinite(va) && Number.isFinite(vb)) return 1;
  }
  return a.topic.localeCompare(b.topic);
}
function inferEducationLevel(grade) {
  const g = grade.toLowerCase();
  if (g.includes("ece") || g.includes("early childhood")) return "ECE";
  const match = ZAMBIAN_GRADES.find((z) => z.label.toLowerCase() === g);
  if (match) return match.level;
  if (g.includes("form 1") || g.includes("form 2") || g.includes("grade 8") || g.includes("grade 9")) {
    return "Junior Secondary";
  }
  if (g.includes("form 3") || g.includes("form 4") || g.includes("form 5") || g.includes("form 6") || g.includes("grade 10") || g.includes("grade 11") || g.includes("grade 12") || g.includes("a-level")) {
    return "Senior Secondary";
  }
  return "Primary";
}
function buildSeedDatabase() {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return {
    version: 1,
    updatedAt: now,
    documents: [],
    records: [],
    history: []
  };
}
var CurriculumDatabase = class {
  constructor() {
    this.persistenceHook = null;
    this.cachePublished = null;
    this.cachePublishedById = null;
    this.cacheGrades = /* @__PURE__ */ new Map();
    this.cacheSubjects = /* @__PURE__ */ new Map();
    this.cacheTopics = /* @__PURE__ */ new Map();
    this.cacheDiagnostics = /* @__PURE__ */ new Map();
    ensureDirs();
    this.data = this.load();
  }
  invalidateCache() {
    this.cachePublished = null;
    this.cachePublishedById = null;
    this.cacheGrades.clear();
    this.cacheSubjects.clear();
    this.cacheTopics.clear();
    this.cacheDiagnostics.clear();
  }
  getCacheToken() {
    return `${this.data.version || 1}-${this.data.updatedAt || "0"}`;
  }
  setPersistenceHook(fn) {
    this.persistenceHook = fn;
  }
  getVersion() {
    return this.data.version || 1;
  }
  getSerializedSnapshot() {
    return JSON.stringify(this.data);
  }
  hydrateFromSnapshot(json) {
    try {
      const parsed = JSON.parse(json);
      if (!parsed || !Array.isArray(parsed.records) || !Array.isArray(parsed.documents)) {
        return false;
      }
      this.data = {
        version: typeof parsed.version === "number" && parsed.version > 0 ? parsed.version : 1,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : (/* @__PURE__ */ new Date()).toISOString(),
        documents: parsed.documents,
        records: parsed.records,
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, 500) : []
      };
      this.invalidateCache();
      atomicWriteJson(DB_PATH, this.data);
      return true;
    } catch (err) {
      console.error("Failed to hydrate curriculum DB from snapshot:", err);
      return false;
    }
  }
  load() {
    if (!fs3.existsSync(DB_PATH)) {
      if (fs3.existsSync(SEED_PATH)) {
        try {
          const seedRaw = JSON.parse(fs3.readFileSync(SEED_PATH, "utf-8"));
          if (seedRaw && Array.isArray(seedRaw.records) && Array.isArray(seedRaw.documents)) {
            atomicWriteJson(DB_PATH, seedRaw);
            return seedRaw;
          }
        } catch (err) {
          console.error("Failed to read curriculum-seed.json, falling back to built-in seed:", err);
        }
      }
      const seeded2 = buildSeedDatabase();
      atomicWriteJson(DB_PATH, seeded2);
      return seeded2;
    }
    try {
      const raw = JSON.parse(fs3.readFileSync(DB_PATH, "utf-8"));
      if (raw && Array.isArray(raw.records) && Array.isArray(raw.documents)) {
        let migrated = false;
        const records = raw.records.map((r) => {
          if (r.sourceProvenance) return r;
          migrated = true;
          const inferred = r.sourceDocumentId === "seed-cdc-bank" ? r.id?.startsWith("cdc-gen-") ? "template_seed" : "curated_baseline" : "uploaded_official";
          return { ...r, sourceProvenance: inferred };
        });
        const next = { ...raw, records };
        if (migrated) {
          atomicWriteJson(DB_PATH, next);
        }
        return next;
      }
    } catch (err) {
      console.error("Failed to read curriculum DB, reseeding:", err);
    }
    const seeded = buildSeedDatabase();
    atomicWriteJson(DB_PATH, seeded);
    return seeded;
  }
  recordAudit(action, summary, opts) {
    if (!Array.isArray(this.data.history)) {
      this.data.history = [];
    }
    this.data.history.unshift({
      id: `aud-${crypto4.randomBytes(5).toString("hex")}`,
      action,
      summary,
      recordId: opts?.recordId,
      documentId: opts?.documentId,
      actor: opts?.actor ?? "admin",
      version: opts?.version,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    if (this.data.history.length > 500) {
      this.data.history = this.data.history.slice(0, 500);
    }
  }
  save() {
    this.data.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    this.invalidateCache();
    atomicWriteJson(DB_PATH, this.data);
    if (this.persistenceHook) {
      try {
        this.persistenceHook(this.data.version || 1, JSON.stringify(this.data));
      } catch (err) {
        console.error("Curriculum DB persistence hook failed:", err);
      }
    }
  }
  publishedRecords() {
    if (!this.cachePublished) {
      this.cachePublished = this.data.records.filter(
        (r) => r.status === "published" && r.isActive !== false
      );
    }
    return this.cachePublished;
  }
  getPublishedById() {
    if (!this.cachePublishedById) {
      this.cachePublishedById = new Map(this.publishedRecords().map((r) => [r.id, r]));
    }
    return this.cachePublishedById;
  }
  // ==================== DUPLICATE DETECTION ====================
  findDuplicate(candidate) {
    const cCode = normalizeCode(candidate.topicCode);
    const cTitle = normalizeTitle(candidate.topic);
    const cGrade = candidate.grade.trim().toLowerCase();
    const cSubject = candidate.subject.trim().toLowerCase();
    for (const existing of this.data.records) {
      if (candidate.excludeId && existing.id === candidate.excludeId) continue;
      if (existing.framework !== candidate.framework) continue;
      if (existing.grade.trim().toLowerCase() !== cGrade) continue;
      if (existing.subject.trim().toLowerCase() !== cSubject) continue;
      const eCode = normalizeCode(existing.topicCode);
      const eTitle = normalizeTitle(existing.topic);
      if (cCode && eCode && cCode === eCode && !cCode.startsWith("cdc-")) {
        return {
          recordId: existing.id,
          reason: `Matches existing topic code "${existing.topicCode}" (${existing.status})`
        };
      }
      if (cTitle && eTitle && cTitle === eTitle) {
        return {
          recordId: existing.id,
          reason: `Matches existing topic title "${existing.topic}" (${existing.status})`
        };
      }
    }
    return null;
  }
  // ==================== PUBLIC HIERARCHICAL QUERIES ====================
  getFrameworks() {
    const pub = this.publishedRecords();
    const cbcCount = pub.filter((r) => r.framework === "CBC").length;
    const obcCount = pub.filter((r) => r.framework === "OBC").length;
    return [
      { id: "CBC", label: "New \xB7 Competence-Based Curriculum (CBC)", count: cbcCount },
      { id: "OBC", label: "Old \xB7 Outcome-Based Curriculum (OBC)", count: obcCount }
    ];
  }
  getGrades(framework) {
    const cacheKey = framework || "ALL";
    const cached = this.cacheGrades.get(cacheKey);
    if (cached) return cached;
    const pub = this.publishedRecords().filter(
      (r) => framework ? r.framework === framework : true
    );
    const counts = /* @__PURE__ */ new Map();
    for (const r of pub) {
      counts.set(r.grade, (counts.get(r.grade) ?? 0) + 1);
    }
    const ordered = ZAMBIAN_GRADES.map((g) => ({
      label: g.label,
      level: g.label.toLowerCase().includes("ece") ? "ECE" : g.level,
      topicCount: counts.get(g.label) ?? 0
    }));
    const seen = new Set(ordered.map((o) => o.label));
    for (const [label, count] of counts.entries()) {
      if (!seen.has(label)) {
        ordered.push({
          label,
          level: inferEducationLevel(label),
          topicCount: count
        });
      }
    }
    this.cacheGrades.set(cacheKey, ordered);
    return ordered;
  }
  expandLegacySubject(subject) {
    const low = subject.trim().toLowerCase();
    if (low === "zambian languages (icibemba / cinyanja / chitonga)" || low === "zambian languages") {
      return ["Icibemba", "Cinyanja", "Chitonga", "Silozi", "Kikaonde", "Lunda", "Luvale"];
    }
    if (low === "religious education (2044 / 2046)") {
      return ["Religious Education", "Religious Education (2044)", "Religious Education (2046)"];
    }
    if (low === "commerce and principles of accounts") {
      return ["Commerce", "Principles of Accounts"];
    }
    return [subject];
  }
  subjectMatchesFilter(recordSubject, selectedSubject) {
    const target = selectedSubject.trim().toLowerCase();
    if (recordSubject.trim().toLowerCase() === target) return true;
    return this.expandLegacySubject(recordSubject).some(
      (expanded) => expanded.toLowerCase() === target
    );
  }
  getSubjects(framework, grade) {
    const cacheKey = `${framework || "ALL"}::${(grade || "").trim().toLowerCase()}`;
    const cached = this.cacheSubjects.get(cacheKey);
    if (cached) return cached;
    const pub = this.publishedRecords().filter(
      (r) => framework ? r.framework === framework : true
    );
    const targetLevel = grade ? inferEducationLevel(grade) : null;
    const levelKey = targetLevel === "ECE" ? "Primary" : targetLevel === "Primary" || targetLevel === "Junior Secondary" || targetLevel === "Senior Secondary" ? targetLevel : null;
    const exactCounts = /* @__PURE__ */ new Map();
    for (const r of pub) {
      const expandedNames = this.expandLegacySubject(r.subject);
      for (const name of expandedNames) {
        if (!grade || gradesMatch(r.grade, grade)) {
          exactCounts.set(name, (exactCounts.get(name) ?? 0) + 1);
        }
      }
    }
    const baseSubjects = levelKey ? SUBJECTS_BY_LEVEL[levelKey] : Array.from(
      /* @__PURE__ */ new Set([
        ...SUBJECTS_BY_LEVEL.Primary,
        ...SUBJECTS_BY_LEVEL["Junior Secondary"],
        ...SUBJECTS_BY_LEVEL["Senior Secondary"]
      ])
    );
    const subjectSet = new Set(baseSubjects);
    for (const r of pub) {
      if (!grade || gradesMatch(r.grade, grade)) {
        for (const name of this.expandLegacySubject(r.subject)) {
          subjectSet.add(name);
        }
      }
    }
    const result = Array.from(subjectSet).map((name) => {
      const exact = exactCounts.get(name) ?? 0;
      return {
        name,
        exactGradeCount: exact,
        // Never mislead teachers by displaying counts from other grades
        topicCount: exact
      };
    });
    if (this.cacheSubjects.size > 200) this.cacheSubjects.clear();
    this.cacheSubjects.set(cacheKey, result);
    return result;
  }
  expandRecordTopics(rec) {
    const parts = splitTopicWithSubtopics(rec.topic, rec.subtopics);
    if (parts.length <= 1 && !parts[0]?.isSplit) {
      return [rec];
    }
    return parts.map((part) => ({
      ...rec,
      id: makeVirtualTopicId(rec.id, part.partIndex),
      topic: part.title,
      subtopics: part.subtopics
    }));
  }
  resolveVirtualRecord(rec, partIndex, overrideId) {
    if (partIndex === null) return rec;
    const parts = splitTopicWithSubtopics(rec.topic, rec.subtopics);
    const chosen = parts[partIndex];
    if (!chosen) return rec;
    return {
      ...rec,
      id: overrideId,
      topic: chosen.title,
      subtopics: chosen.subtopics
    };
  }
  getTopics(params) {
    const q = (params.q ?? "").trim().toLowerCase();
    const cacheKey = !q ? `${params.framework || "ALL"}::${params.grade.trim().toLowerCase()}::${params.subject.trim().toLowerCase()}::${params.includeFallbackLevel ? "1" : "0"}` : null;
    if (cacheKey) {
      const cached = this.cacheTopics.get(cacheKey);
      if (cached) return cached;
    }
    const targetLevel = inferEducationLevel(params.grade);
    const pub = this.publishedRecords();
    const matchesQuery = (r) => {
      if (!q) return true;
      return r.topic.toLowerCase().includes(q) || r.topicCode.toLowerCase().includes(q) || r.subtopics.some(
        (s) => s.title.toLowerCase().includes(q) || s.outcomes.some((o) => o.description.toLowerCase().includes(q))
      );
    };
    const bySubject = pub.filter(
      (r) => (!params.framework || r.framework === params.framework) && this.subjectMatchesFilter(r.subject, params.subject)
    ).flatMap((r) => this.expandRecordTopics(r)).filter((r) => matchesQuery(r));
    const exactSeen = /* @__PURE__ */ new Set();
    const exact = bySubject.filter((r) => gradesMatch(r.grade, params.grade)).sort(compareTopicCode).filter((r) => {
      const key = normalizeTitle(r.topic);
      if (!key || exactSeen.has(key)) return false;
      exactSeen.add(key);
      return true;
    }).map((r) => ({ ...r, matchScope: "exact_grade" }));
    const seenKeys = new Set(exactSeen);
    const levelShared = params.includeFallbackLevel === true ? bySubject.filter(
      (r) => !gradesMatch(r.grade, params.grade) && r.educationLevel === targetLevel && !seenKeys.has(normalizeTitle(r.topic))
    ).sort(compareTopicCode).map((r) => {
      seenKeys.add(normalizeTitle(r.topic));
      return { ...r, matchScope: "level_shared" };
    }) : [];
    const result = [...exact, ...levelShared];
    if (cacheKey) {
      if (this.cacheTopics.size > 300) this.cacheTopics.clear();
      this.cacheTopics.set(cacheKey, result);
    }
    return result;
  }
  getSelectionDiagnostics(params) {
    const cacheKey = `${params.framework || "ALL"}::${params.grade.trim().toLowerCase()}::${params.subject.trim().toLowerCase()}`;
    const cached = this.cacheDiagnostics.get(cacheKey);
    if (cached) return cached;
    const otherFw = params.framework === "CBC" ? "OBC" : params.framework === "OBC" ? "CBC" : void 0;
    let exactPublishedCount = 0;
    let draftCount = 0;
    let otherFrameworkCount = 0;
    const otherGradeCounts = /* @__PURE__ */ new Map();
    for (const r of this.data.records) {
      if (!this.subjectMatchesFilter(r.subject, params.subject)) continue;
      const isExactGrade = gradesMatch(r.grade, params.grade);
      const isPublishedActive = r.status === "published" && r.isActive !== false;
      if (params.framework && r.framework === params.framework) {
        if (isExactGrade) {
          if (isPublishedActive) exactPublishedCount++;
          else if (r.status === "draft" || r.status === "approved") draftCount++;
        } else if (isPublishedActive) {
          const label = normalizeGradeLabel(r.grade) ?? r.grade;
          otherGradeCounts.set(label, (otherGradeCounts.get(label) ?? 0) + 1);
        }
      } else if (otherFw && r.framework === otherFw && isExactGrade && isPublishedActive) {
        otherFrameworkCount++;
      } else if (!params.framework && isExactGrade) {
        if (isPublishedActive) exactPublishedCount++;
        else if (r.status === "draft" || r.status === "approved") draftCount++;
      }
    }
    const otherGradesWithSubject = Array.from(otherGradeCounts.entries()).map(([grade, count]) => ({ grade, count })).sort((a, b) => b.count - a.count).slice(0, 6);
    const result = {
      exactPublishedCount,
      draftCount,
      otherFrameworkCount,
      otherFramework: otherFw,
      otherGradesWithSubject
    };
    if (this.cacheDiagnostics.size > 300) this.cacheDiagnostics.clear();
    this.cacheDiagnostics.set(cacheKey, result);
    return result;
  }
  getSubtopics(params) {
    const q = (params.q ?? "").trim().toLowerCase();
    const byId = this.getPublishedById();
    const out = [];
    const seenSubKeys = /* @__PURE__ */ new Set();
    for (const rawId of params.topicIds) {
      const { baseId, partIndex } = parseVirtualTopicId(rawId);
      const baseRec = byId.get(baseId);
      if (!baseRec) continue;
      if (params.framework && baseRec.framework !== params.framework) continue;
      const rec = this.resolveVirtualRecord(baseRec, partIndex, rawId);
      for (const sub of rec.subtopics) {
        const dedupeKey = `${rec.id}::${sub.id}`;
        if (seenSubKeys.has(dedupeKey)) continue;
        seenSubKeys.add(dedupeKey);
        if (q && !sub.title.toLowerCase().includes(q) && !sub.code.toLowerCase().includes(q) && !sub.outcomes.some((o) => o.description.toLowerCase().includes(q))) {
          continue;
        }
        out.push({
          ...sub,
          topicId: rec.id,
          topicTitle: rec.topic,
          topicCode: rec.topicCode
        });
      }
    }
    return out;
  }
  getOutcomes(params) {
    const subSet = params.subtopicIds?.length ? new Set(params.subtopicIds) : null;
    const q = (params.q ?? "").trim().toLowerCase();
    const results = [];
    const recordsToScan = (() => {
      if (params.topicIds?.length) {
        const byId = this.getPublishedById();
        const resolved = [];
        for (const rawId of params.topicIds) {
          const { baseId, partIndex } = parseVirtualTopicId(rawId);
          const baseRec = byId.get(baseId);
          if (!baseRec) continue;
          if (params.framework && baseRec.framework !== params.framework) continue;
          resolved.push(this.resolveVirtualRecord(baseRec, partIndex, rawId));
        }
        return resolved;
      }
      return this.publishedRecords().filter(
        (rec) => params.framework ? rec.framework === params.framework : true
      );
    })();
    const seenOutcomeKeys = /* @__PURE__ */ new Set();
    for (const rec of recordsToScan) {
      for (const sub of rec.subtopics) {
        if (subSet && !subSet.has(sub.id)) continue;
        for (const outcome of sub.outcomes) {
          const dedupeKey = `${rec.id}::${sub.id}::${outcome.id}`;
          if (seenOutcomeKeys.has(dedupeKey)) continue;
          seenOutcomeKeys.add(dedupeKey);
          if (q && !outcome.description.toLowerCase().includes(q) && !outcome.code.toLowerCase().includes(q) && !outcome.contentAreas.some((c) => c.toLowerCase().includes(q))) {
            continue;
          }
          results.push({
            ...outcome,
            topicId: rec.id,
            topicTitle: rec.topic,
            subtopicId: sub.id,
            subtopicTitle: sub.title,
            sourceReference: rec.sourceReference
          });
        }
      }
    }
    return results;
  }
  getCurriculumContext(params) {
    const subSet = params.subtopicIds?.length ? new Set(params.subtopicIds) : null;
    const outSet = params.outcomeIds?.length ? new Set(params.outcomeIds) : null;
    const matchingRecords = params.topicIds?.length ? (() => {
      const byId = new Map(this.publishedRecords().map((r) => [r.id, r]));
      const resolved = [];
      for (const rawId of params.topicIds) {
        const { baseId, partIndex } = parseVirtualTopicId(rawId);
        const baseRec = byId.get(baseId);
        if (!baseRec || baseRec.framework !== params.framework) continue;
        resolved.push(this.resolveVirtualRecord(baseRec, partIndex, rawId));
      }
      return resolved;
    })() : this.getTopics({
      framework: params.framework,
      grade: params.grade,
      subject: params.subject
    });
    const topics = matchingRecords.map((rec) => ({
      id: rec.id,
      code: rec.topicCode,
      topic: rec.topic,
      sourceReference: rec.sourceReference,
      competences: rec.competences,
      values: rec.values,
      crossCuttingIssues: rec.crossCuttingIssues,
      recommendedAids: rec.recommendedAids,
      subtopics: rec.subtopics.filter((s) => !subSet || subSet.has(s.id)).map((s) => ({
        id: s.id,
        code: s.code,
        title: s.title,
        outcomes: s.outcomes.filter((o) => !outSet || outSet.has(o.id)).map((o) => ({
          id: o.id,
          code: o.code,
          description: o.description,
          contentAreas: o.contentAreas,
          skillsValues: o.skillsValues,
          suggestedActivities: o.suggestedActivities,
          assessmentGuidelines: o.assessmentGuidelines
        }))
      }))
    }));
    return {
      framework: params.framework,
      grade: params.grade,
      subject: params.subject,
      topics
    };
  }
  getStats() {
    const byFramework = {};
    const byLevel = {};
    const byProvenance = {};
    const grades = /* @__PURE__ */ new Set();
    const subjects = /* @__PURE__ */ new Set();
    let publishedRecords = 0;
    let draftRecords = 0;
    let approvedRecords = 0;
    let duplicateFlags = 0;
    for (const r of this.data.records) {
      const prov = r.sourceProvenance || "uploaded_official";
      byProvenance[prov] = (byProvenance[prov] ?? 0) + 1;
      if (r.status === "published") {
        publishedRecords++;
        byFramework[r.framework] = (byFramework[r.framework] ?? 0) + 1;
        byLevel[r.educationLevel] = (byLevel[r.educationLevel] ?? 0) + 1;
        grades.add(r.grade);
        subjects.add(r.subject);
      } else if (r.status === "draft") {
        draftRecords++;
      } else if (r.status === "approved") {
        approvedRecords++;
      }
      if (r.duplicateOfId) {
        duplicateFlags++;
      }
    }
    return {
      totalRecords: this.data.records.length,
      publishedRecords,
      draftRecords,
      approvedRecords,
      duplicateFlags,
      totalDocuments: this.data.documents.length,
      byFramework,
      byLevel,
      byProvenance,
      totalGrades: grades.size,
      totalSubjects: subjects.size
    };
  }
  // ==================== ADMIN OPERATIONS ====================
  listDocuments() {
    return [...this.data.documents].sort(
      (a, b) => b.uploadedAt.localeCompare(a.uploadedAt)
    );
  }
  addDocument(doc) {
    this.data.documents.unshift(doc);
    this.save();
    return doc;
  }
  updateDocument(id, patch) {
    const idx = this.data.documents.findIndex((d) => d.id === id);
    if (idx < 0) return null;
    this.data.documents[idx] = { ...this.data.documents[idx], ...patch };
    this.save();
    return this.data.documents[idx];
  }
  listRecords(filter) {
    const q = (filter?.q ?? "").trim().toLowerCase();
    return this.data.records.filter((r) => {
      if (filter?.status && filter.status !== "all" && r.status !== filter.status) {
        return false;
      }
      if (filter?.framework && r.framework !== filter.framework) return false;
      if (filter?.grade && !gradesMatch(r.grade, filter.grade)) return false;
      if (filter?.subject && r.subject.toLowerCase() !== filter.subject.toLowerCase()) {
        return false;
      }
      if (filter?.sourceDocumentId && r.sourceDocumentId !== filter.sourceDocumentId) {
        return false;
      }
      if (q) {
        const hit = r.topic.toLowerCase().includes(q) || r.topicCode.toLowerCase().includes(q) || r.subject.toLowerCase().includes(q) || r.grade.toLowerCase().includes(q) || r.sourceReference.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  addDraftRecords(items, sourceDocumentId) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const created = [];
    let duplicateCount = 0;
    for (const item of items) {
      const normalizedGrade = item.grade && item.grade.trim() ? normalizeGradeLabel(item.grade) ?? item.grade.trim() : "Needs Grade Review";
      const gradeNeedsReview = normalizedGrade === "Needs Grade Review";
      const id = `cur-${slug(item.subject)}-${crypto4.randomBytes(4).toString("hex")}`;
      const dup = this.findDuplicate({
        framework: item.framework,
        grade: normalizedGrade,
        subject: item.subject,
        topicCode: item.topicCode,
        topic: item.topic
      });
      if (dup) duplicateCount++;
      const subtopics = (item.subtopics.length > 0 ? item.subtopics : [
        {
          code: item.topicCode ? `${item.topicCode}.1` : "1.1",
          title: item.topic,
          outcomes: []
        }
      ]).map((sub, sIdx) => ({
        id: `${id}-s${sIdx + 1}`,
        code: sub.code || `${item.topicCode || "1"}.${sIdx + 1}`,
        title: sub.title,
        outcomes: (sub.outcomes ?? []).map((o, oIdx) => ({
          id: `${id}-s${sIdx + 1}-o${oIdx + 1}`,
          code: o.code || `${sub.code || sIdx + 1}.${oIdx + 1}`,
          description: o.description,
          contentAreas: o.contentAreas ?? [],
          skillsValues: o.skillsValues ?? [],
          suggestedActivities: o.suggestedActivities ?? [],
          assessmentGuidelines: o.assessmentGuidelines ?? []
        }))
      }));
      const rec = {
        id,
        framework: item.framework,
        educationLevel: gradeNeedsReview ? "Primary" : item.educationLevel ?? inferEducationLevel(normalizedGrade),
        grade: normalizedGrade,
        subject: item.subject,
        term: item.term,
        topicCode: item.topicCode || "",
        topic: item.topic,
        subtopics,
        competences: item.competences ?? [],
        values: item.values ?? [],
        crossCuttingIssues: item.crossCuttingIssues ?? [],
        recommendedAids: item.recommendedAids ?? [],
        sourceDocumentId,
        sourceReference: item.sourceReference,
        sourceProvenance: "uploaded_official",
        status: "draft",
        duplicateOfId: dup?.recordId,
        duplicateReason: dup?.reason ?? (gradeNeedsReview ? "No exact grade/form heading was detected \u2014 assign the grade before publishing." : void 0),
        createdAt: now,
        updatedAt: now
      };
      this.data.records.unshift(rec);
      created.push(rec);
    }
    this.data.version = (this.data.version || 1) + 1;
    this.recordAudit(
      "upload_extract",
      `Added ${created.length} draft record(s) from source document (${duplicateCount} potential duplicate(s) flagged).`,
      { documentId: sourceDocumentId }
    );
    this.save();
    return { records: created, duplicateCount };
  }
  addSyncedCdcRecords(items, sourceDocumentId, sourceTitle) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let addedCount = 0;
    let draftReviewCount = 0;
    let skippedDuplicates = 0;
    const gradesSet = /* @__PURE__ */ new Set();
    if (!this.data.documents.some((d) => d.id === sourceDocumentId)) {
      this.data.documents.unshift({
        id: sourceDocumentId,
        originalFilename: sourceTitle,
        storedFilename: "",
        mimeType: "application/pdf",
        sizeBytes: 0,
        extractionMethod: "gemini",
        extractionStatus: "processed",
        extractionNotes: `Synced from official CDC Digital Library resource: ${sourceTitle}`,
        extractedCount: 0,
        duplicateCount: 0,
        status: "published",
        uploadedAt: now,
        uploadedBy: "admin-cdc-sync"
      });
    }
    for (const item of items) {
      if (!item.topic || !item.topic.trim()) continue;
      const needsGradeReview = Boolean(item.gradeUncertain) || !item.grade || !item.grade.trim();
      const targetGrade = needsGradeReview ? item.grade?.trim() || "Needs Grade Review" : item.grade.trim();
      const dup = this.findDuplicate({
        framework: item.framework,
        grade: targetGrade,
        subject: item.subject,
        topicCode: item.topicCode,
        topic: item.topic
      });
      if (dup) {
        skippedDuplicates++;
        continue;
      }
      const id = `cdc-sync-${slug(item.subject)}-${crypto4.randomBytes(4).toString("hex")}`;
      const subtopics = (item.subtopics.length > 0 ? item.subtopics : [
        {
          code: item.topicCode ? `${item.topicCode}.1` : "1.1",
          title: item.topic,
          outcomes: []
        }
      ]).map((sub, sIdx) => ({
        id: `${id}-s${sIdx + 1}`,
        code: sub.code || `${item.topicCode || "1"}.${sIdx + 1}`,
        title: sub.title,
        outcomes: (sub.outcomes ?? []).map((o, oIdx) => ({
          id: `${id}-s${sIdx + 1}-o${oIdx + 1}`,
          code: o.code || `${sub.code || sIdx + 1}.${oIdx + 1}`,
          description: o.description,
          contentAreas: o.contentAreas ?? [],
          skillsValues: o.skillsValues ?? [],
          suggestedActivities: o.suggestedActivities ?? [],
          assessmentGuidelines: o.assessmentGuidelines ?? []
        }))
      }));
      this.data.records.unshift({
        id,
        framework: item.framework,
        educationLevel: item.educationLevel ?? inferEducationLevel(targetGrade),
        grade: targetGrade,
        subject: item.subject,
        term: item.term,
        topicCode: item.topicCode || "",
        topic: item.topic.trim(),
        subtopics,
        competences: item.competences ?? [],
        values: item.values ?? [],
        crossCuttingIssues: item.crossCuttingIssues ?? [],
        recommendedAids: item.recommendedAids ?? [],
        sourceDocumentId,
        sourceReference: item.sourceReference || sourceTitle,
        sourceProvenance: "uploaded_official",
        status: needsGradeReview ? "draft" : "published",
        duplicateReason: needsGradeReview ? "No explicit grade/form heading was detected \u2014 assign the exact grade in Admin Console before publishing." : void 0,
        isActive: !needsGradeReview,
        version: 1,
        createdAt: now,
        updatedAt: now
      });
      if (needsGradeReview) {
        draftReviewCount++;
      } else {
        addedCount++;
        gradesSet.add(targetGrade);
      }
    }
    const totalAdded = addedCount + draftReviewCount;
    const doc = this.data.documents.find((d) => d.id === sourceDocumentId);
    if (doc) {
      doc.extractedCount += totalAdded;
      doc.duplicateCount += skippedDuplicates;
      doc.status = draftReviewCount > 0 && addedCount === 0 ? "pending_review" : "published";
    }
    if (totalAdded > 0) {
      this.data.version = (this.data.version || 1) + 1;
      const gradesList = Array.from(gradesSet);
      const gradesSummary = gradesList.length > 0 ? ` across ${gradesList.join(", ")}` : "";
      const reviewSummary = draftReviewCount > 0 ? `, ${draftReviewCount} held in drafts for grade review` : "";
      this.recordAudit(
        "publish",
        `Synced ${addedCount} published topic(s)${gradesSummary} from "${sourceTitle}" (${skippedDuplicates} existing skipped${reviewSummary}).`,
        { documentId: sourceDocumentId, actor: "admin-cdc-sync" }
      );
      this.save();
    }
    return {
      addedCount,
      draftReviewCount,
      skippedDuplicates,
      gradesAdded: Array.from(gradesSet)
    };
  }
  updateRecord(id, patch) {
    const idx = this.data.records.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    const current = this.data.records[idx];
    const nextVersion = (current.version ?? 1) + 1;
    const next = {
      ...current,
      ...patch,
      id: current.id,
      version: nextVersion,
      educationLevel: patch.grade ? inferEducationLevel(patch.grade) : patch.educationLevel ?? current.educationLevel,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const dup = this.findDuplicate({
      framework: next.framework,
      grade: next.grade,
      subject: next.subject,
      topicCode: next.topicCode,
      topic: next.topic,
      excludeId: next.id
    });
    next.duplicateOfId = dup?.recordId;
    next.duplicateReason = dup?.reason;
    this.data.records[idx] = next;
    this.data.version = (this.data.version || 1) + 1;
    this.recordAudit(
      "edit",
      `Updated "${next.topic}" (${next.framework} ${next.grade} ${next.subject}) to v${nextVersion}.`,
      { recordId: next.id, version: nextVersion }
    );
    this.save();
    return next;
  }
  toggleRecordActive(id, isActive) {
    const idx = this.data.records.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    const current = this.data.records[idx];
    const nextVersion = (current.version ?? 1) + 1;
    const updated = {
      ...current,
      isActive,
      version: nextVersion,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.data.records[idx] = updated;
    this.data.version = (this.data.version || 1) + 1;
    this.recordAudit(
      isActive ? "activate" : "deactivate",
      `${isActive ? "Activated" : "Deactivated"} "${updated.topic}" (${updated.grade} ${updated.subject}).`,
      { recordId: updated.id, version: nextVersion }
    );
    this.save();
    return updated;
  }
  addSubtopic(recordId, payload) {
    const idx = this.data.records.findIndex((r) => r.id === recordId);
    if (idx < 0) return null;
    const current = this.data.records[idx];
    const sIdx = current.subtopics.length + 1;
    const subId = `${current.id}-s${sIdx}-${crypto4.randomBytes(2).toString("hex")}`;
    const subCode = payload.code?.trim() || `${current.topicCode || "1"}.${sIdx}`;
    const outcomes = payload.outcomeDescription?.trim() ? [
      {
        id: `${subId}-o1`,
        code: `${subCode}.1`,
        description: payload.outcomeDescription.trim(),
        contentAreas: payload.contentAreas ?? [],
        skillsValues: payload.skillsValues ?? [],
        suggestedActivities: payload.suggestedActivities ?? [],
        assessmentGuidelines: payload.assessmentGuidelines ?? []
      }
    ] : [];
    const nextVersion = (current.version ?? 1) + 1;
    const updated = {
      ...current,
      subtopics: [
        ...current.subtopics,
        {
          id: subId,
          code: subCode,
          title: payload.title.trim(),
          outcomes
        }
      ],
      version: nextVersion,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.data.records[idx] = updated;
    this.data.version = (this.data.version || 1) + 1;
    this.recordAudit(
      "add_subtopic",
      `Added subtopic "${payload.title.trim()}" to "${updated.topic}" (v${nextVersion}).`,
      { recordId: updated.id, version: nextVersion }
    );
    this.save();
    return updated;
  }
  approveRecord(id) {
    const idx = this.data.records.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    const current = this.data.records[idx];
    const nextVersion = (current.version ?? 1) + 1;
    this.data.records[idx] = {
      ...current,
      status: "published",
      isActive: true,
      version: nextVersion,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.data.version = (this.data.version || 1) + 1;
    this.recordAudit(
      "publish",
      `Approved & published "${current.topic}" (${current.framework} ${current.grade} ${current.subject}) v${nextVersion}.`,
      { recordId: current.id, version: nextVersion }
    );
    this.save();
    return this.data.records[idx];
  }
  bulkPublishDocument(sourceDocumentId, includeDuplicates = false) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let publishedCount = 0;
    let skippedDuplicates = 0;
    for (let i = 0; i < this.data.records.length; i++) {
      const rec = this.data.records[i];
      if (rec.sourceDocumentId !== sourceDocumentId) continue;
      if (rec.status === "published") continue;
      if (rec.duplicateOfId && !includeDuplicates) {
        skippedDuplicates++;
        continue;
      }
      this.data.records[i] = {
        ...rec,
        status: "published",
        isActive: true,
        version: (rec.version ?? 1) + 1,
        updatedAt: now
      };
      publishedCount++;
    }
    const docIdx = this.data.documents.findIndex((d) => d.id === sourceDocumentId);
    if (docIdx >= 0) {
      this.data.documents[docIdx] = {
        ...this.data.documents[docIdx],
        status: skippedDuplicates > 0 ? "approved" : "published"
      };
    }
    this.data.version = (this.data.version || 1) + 1;
    this.recordAudit(
      "publish",
      `Bulk-published ${publishedCount} record(s) from document (${skippedDuplicates} duplicate(s) skipped).`,
      { documentId: sourceDocumentId }
    );
    this.save();
    return { publishedCount, skippedDuplicates };
  }
  deleteRecord(id) {
    const target = this.data.records.find((r) => r.id === id);
    if (!target) return false;
    this.data.records = this.data.records.filter((r) => r.id !== id);
    this.data.version = (this.data.version || 1) + 1;
    this.recordAudit(
      "delete",
      `Deleted "${target.topic}" (${target.framework} ${target.grade} ${target.subject}).`,
      { recordId: id }
    );
    this.save();
    return true;
  }
  deleteDocument(sourceDocumentId) {
    const doc = this.data.documents.find((d) => d.id === sourceDocumentId) ?? null;
    const beforeCount = this.data.records.length;
    this.data.records = this.data.records.filter((r) => r.sourceDocumentId !== sourceDocumentId);
    const removedRecordsCount = beforeCount - this.data.records.length;
    if (!doc && removedRecordsCount === 0) {
      return null;
    }
    if (doc) {
      this.data.documents = this.data.documents.filter((d) => d.id !== sourceDocumentId);
    }
    this.data.version = (this.data.version || 1) + 1;
    this.recordAudit(
      "delete",
      `Deleted entire source document "${doc?.originalFilename || sourceDocumentId}" and ${removedRecordsCount} linked topic record(s).`,
      { documentId: sourceDocumentId }
    );
    this.save();
    return {
      deletedDoc: doc,
      removedRecordsCount,
      storedFilename: doc?.storedFilename || ""
    };
  }
  getHistory(limit = 100) {
    return (this.data.history ?? []).slice(0, limit);
  }
  getCompletenessReport() {
    const groups = /* @__PURE__ */ new Map();
    for (const r of this.data.records) {
      const key = `${r.framework}::${r.grade}::${r.subject}`;
      let row = groups.get(key);
      if (!row) {
        row = {
          framework: r.framework,
          educationLevel: r.educationLevel,
          grade: r.grade,
          subject: r.subject,
          totalTopics: 0,
          activeTopics: 0,
          inactiveTopics: 0,
          draftTopics: 0,
          totalSubtopics: 0,
          totalOutcomes: 0,
          topicsMissingOutcomes: 0,
          completenessPct: 0
        };
        groups.set(key, row);
      }
      row.totalTopics++;
      if (r.status === "draft") {
        row.draftTopics++;
      } else if (r.isActive === false) {
        row.inactiveTopics++;
      } else {
        row.activeTopics++;
      }
      row.totalSubtopics += r.subtopics.length;
      const outCount = r.subtopics.reduce((acc, s) => acc + s.outcomes.length, 0);
      row.totalOutcomes += outCount;
      if (outCount === 0) {
        row.topicsMissingOutcomes++;
      }
    }
    const rows = Array.from(groups.values()).map((row) => {
      const withOutcomes = row.totalTopics - row.topicsMissingOutcomes;
      const outcomeScore = row.totalTopics > 0 ? withOutcomes / row.totalTopics : 0;
      const activeScore = row.totalTopics > 0 ? row.activeTopics / row.totalTopics : 0;
      row.completenessPct = Math.round((outcomeScore * 0.65 + activeScore * 0.35) * 100);
      return row;
    });
    return rows.sort((a, b) => {
      if (a.framework !== b.framework) return a.framework.localeCompare(b.framework);
      if (a.grade !== b.grade) return a.grade.localeCompare(b.grade);
      return a.subject.localeCompare(b.subject);
    });
  }
  getVersionSummary() {
    const activePublished = this.data.records.filter(
      (r) => r.status === "published" && r.isActive !== false
    ).length;
    const inactiveRecords = this.data.records.filter((r) => r.isActive === false).length;
    return {
      dbVersion: this.data.version || 1,
      updatedAt: this.data.updatedAt,
      totalRecords: this.data.records.length,
      activePublished,
      inactiveRecords,
      documentsCount: this.data.documents.length,
      recentUpdates: this.getHistory(25)
    };
  }
  bulkAssignGradeAndPublish(ids, grade, framework) {
    const cleanGrade = grade.trim();
    if (!cleanGrade || !Array.isArray(ids) || ids.length === 0) {
      return { updatedCount: 0, skippedCount: ids?.length ?? 0 };
    }
    const idSet = new Set(ids.filter((x) => typeof x === "string" && x.trim().length > 0));
    const level = inferEducationLevel(cleanGrade);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let updatedCount = 0;
    let skippedCount = 0;
    for (let i = 0; i < this.data.records.length; i++) {
      const rec = this.data.records[i];
      if (!idSet.has(rec.id)) continue;
      const nextFw = framework ?? rec.framework;
      const nextVersion = (rec.version ?? 1) + 1;
      const dup = this.findDuplicate({
        framework: nextFw,
        grade: cleanGrade,
        subject: rec.subject,
        topicCode: rec.topicCode,
        topic: rec.topic,
        excludeId: rec.id
      });
      this.data.records[i] = {
        ...rec,
        framework: nextFw,
        grade: cleanGrade,
        educationLevel: level,
        status: "published",
        isActive: true,
        duplicateOfId: dup?.recordId,
        duplicateReason: dup?.reason,
        version: nextVersion,
        updatedAt: now
      };
      updatedCount++;
    }
    skippedCount = Math.max(0, idSet.size - updatedCount);
    if (updatedCount > 0) {
      this.data.version = (this.data.version || 1) + 1;
      this.recordAudit(
        "publish",
        `Bulk-assigned grade "${cleanGrade}"${framework ? ` (${framework})` : ""} and published ${updatedCount} draft record(s).`
      );
      this.save();
    }
    return { updatedCount, skippedCount };
  }
  exportDatabase() {
    return {
      version: this.data.version || 1,
      updatedAt: this.data.updatedAt || (/* @__PURE__ */ new Date()).toISOString(),
      documents: [...this.data.documents],
      records: [...this.data.records],
      history: [...this.data.history ?? []]
    };
  }
  importDatabase(payload, mode) {
    if (!payload || typeof payload !== "object") {
      throw new Error("Backup file must be a valid JSON object.");
    }
    const raw = payload;
    if (!Array.isArray(raw.records)) {
      throw new Error('Backup file is missing a valid "records" array.');
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const validStatuses = /* @__PURE__ */ new Set(["draft", "approved", "published"]);
    const validProvs = /* @__PURE__ */ new Set(["uploaded_official", "curated_baseline", "template_seed"]);
    const sanitizedDocs = Array.isArray(raw.documents) ? raw.documents.filter((d) => Boolean(d && typeof d === "object" && typeof d.id === "string" && typeof d.originalFilename === "string")).slice(0, 1e3).map((d) => ({
      ...d,
      id: d.id.slice(0, 120),
      originalFilename: d.originalFilename.slice(0, 200),
      storedFilename: typeof d.storedFilename === "string" ? d.storedFilename.slice(0, 200) : "",
      mimeType: typeof d.mimeType === "string" ? d.mimeType.slice(0, 100) : "application/pdf",
      sizeBytes: Number.isFinite(Number(d.sizeBytes)) ? Math.max(0, Number(d.sizeBytes)) : 0,
      extractedCount: Number.isFinite(Number(d.extractedCount)) ? Math.max(0, Number(d.extractedCount)) : 0,
      duplicateCount: Number.isFinite(Number(d.duplicateCount)) ? Math.max(0, Number(d.duplicateCount)) : 0,
      extractionNotes: typeof d.extractionNotes === "string" ? d.extractionNotes.slice(0, 600) : "",
      uploadedAt: typeof d.uploadedAt === "string" ? d.uploadedAt : now,
      uploadedBy: typeof d.uploadedBy === "string" ? d.uploadedBy.slice(0, 80) : "backup-import"
    })) : [];
    const sanitizedRecords = [];
    for (const item of raw.records.slice(0, 2e4)) {
      if (!item || typeof item !== "object") continue;
      const r = item;
      const fw = r.framework === "CBC" || r.framework === "OBC" ? r.framework : "CBC";
      const grade = typeof r.grade === "string" ? r.grade.trim().slice(0, 80) : "";
      const subject = typeof r.subject === "string" ? r.subject.trim().slice(0, 100) : "";
      const topic = typeof r.topic === "string" ? r.topic.trim().slice(0, 220) : "";
      if (!grade || !subject || !topic) continue;
      const id = typeof r.id === "string" && r.id.trim().length > 0 ? r.id.trim().slice(0, 120) : `imp-${slug(subject)}-${crypto4.randomBytes(4).toString("hex")}`;
      const subtopics = Array.isArray(r.subtopics) ? r.subtopics.filter((s) => Boolean(s && typeof s === "object" && typeof s.title === "string")).slice(0, 100).map((s, sIdx) => ({
        id: typeof s.id === "string" && s.id.trim() ? s.id.slice(0, 140) : `${id}-s${sIdx + 1}`,
        code: typeof s.code === "string" ? s.code.slice(0, 40) : `${sIdx + 1}`,
        title: s.title.trim().slice(0, 220),
        outcomes: Array.isArray(s.outcomes) ? s.outcomes.filter((o) => Boolean(o && typeof o === "object" && typeof o.description === "string")).slice(0, 100).map((o, oIdx) => ({
          id: typeof o.id === "string" && o.id.trim() ? o.id.slice(0, 160) : `${id}-s${sIdx + 1}-o${oIdx + 1}`,
          code: typeof o.code === "string" ? o.code.slice(0, 40) : `${sIdx + 1}.${oIdx + 1}`,
          description: o.description.trim().slice(0, 600),
          contentAreas: Array.isArray(o.contentAreas) ? o.contentAreas.filter((x) => typeof x === "string").map((x) => x.slice(0, 200)) : [],
          skillsValues: Array.isArray(o.skillsValues) ? o.skillsValues.filter((x) => typeof x === "string").map((x) => x.slice(0, 120)) : [],
          suggestedActivities: Array.isArray(o.suggestedActivities) ? o.suggestedActivities.filter((x) => typeof x === "string").map((x) => x.slice(0, 300)) : [],
          assessmentGuidelines: Array.isArray(o.assessmentGuidelines) ? o.assessmentGuidelines.filter((x) => typeof x === "string").map((x) => x.slice(0, 300)) : []
        })) : []
      })) : [];
      const status = r.status && validStatuses.has(r.status) ? r.status : "published";
      const sourceProvenance = r.sourceProvenance && validProvs.has(r.sourceProvenance) ? r.sourceProvenance : "uploaded_official";
      sanitizedRecords.push({
        id,
        framework: fw,
        educationLevel: r.educationLevel ?? inferEducationLevel(grade),
        grade,
        subject,
        term: r.term,
        topicCode: typeof r.topicCode === "string" ? r.topicCode.slice(0, 40) : "",
        topic,
        subtopics,
        competences: Array.isArray(r.competences) ? r.competences.filter((x) => typeof x === "string").map((x) => x.slice(0, 120)) : [],
        values: Array.isArray(r.values) ? r.values.filter((x) => typeof x === "string").map((x) => x.slice(0, 120)) : [],
        crossCuttingIssues: Array.isArray(r.crossCuttingIssues) ? r.crossCuttingIssues.filter((x) => typeof x === "string").map((x) => x.slice(0, 120)) : [],
        recommendedAids: Array.isArray(r.recommendedAids) ? r.recommendedAids.filter((x) => typeof x === "string").map((x) => x.slice(0, 140)) : [],
        sourceDocumentId: typeof r.sourceDocumentId === "string" ? r.sourceDocumentId.slice(0, 120) : "backup-import",
        sourceReference: typeof r.sourceReference === "string" ? r.sourceReference.slice(0, 220) : `Imported ${fw} ${grade} ${subject}`,
        sourceProvenance,
        status,
        isActive: r.isActive !== false,
        duplicateOfId: typeof r.duplicateOfId === "string" ? r.duplicateOfId.slice(0, 120) : void 0,
        duplicateReason: typeof r.duplicateReason === "string" ? r.duplicateReason.slice(0, 260) : void 0,
        version: Number.isFinite(Number(r.version)) ? Math.max(1, Number(r.version)) : 1,
        createdAt: typeof r.createdAt === "string" ? r.createdAt : now,
        updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : now
      });
    }
    if (sanitizedRecords.length === 0) {
      throw new Error("Backup file contained no valid syllabus records.");
    }
    let addedCount = 0;
    let skippedDuplicates = 0;
    if (mode === "replace") {
      this.data.documents = sanitizedDocs.length > 0 ? sanitizedDocs : this.data.documents;
      this.data.records = sanitizedRecords;
      addedCount = sanitizedRecords.length;
    } else {
      const existingDocIds = new Set(this.data.documents.map((d) => d.id));
      for (const doc of sanitizedDocs) {
        if (!existingDocIds.has(doc.id)) {
          this.data.documents.push(doc);
          existingDocIds.add(doc.id);
        }
      }
      const existingIds = new Set(this.data.records.map((r) => r.id));
      for (const rec of sanitizedRecords) {
        if (existingIds.has(rec.id)) {
          skippedDuplicates++;
          continue;
        }
        const dup = this.findDuplicate({
          framework: rec.framework,
          grade: rec.grade,
          subject: rec.subject,
          topicCode: rec.topicCode,
          topic: rec.topic
        });
        if (dup) {
          skippedDuplicates++;
          continue;
        }
        this.data.records.unshift(rec);
        existingIds.add(rec.id);
        addedCount++;
      }
    }
    this.data.version = (this.data.version || 1) + 1;
    this.recordAudit(
      "publish",
      `Imported syllabus backup (${mode}): ${addedCount} record(s) loaded, ${skippedDuplicates} duplicate(s) skipped.`
    );
    this.save();
    return {
      addedCount,
      skippedDuplicates,
      totalRecords: this.data.records.length
    };
  }
  cleanupNearDuplicates() {
    const STOPWORDS2 = /* @__PURE__ */ new Set([
      "the",
      "and",
      "for",
      "with",
      "from",
      "into",
      "that",
      "this",
      "are",
      "was",
      "were",
      "their",
      "about",
      "using",
      "introduction",
      "overview",
      "unit",
      "topic",
      "of",
      "in",
      "to",
      "on",
      "at",
      "by",
      "as",
      "an",
      "a",
      "or"
    ]);
    const tokenize = (title) => {
      const cleaned = normalizeTitle(title);
      const out = /* @__PURE__ */ new Set();
      for (const raw of cleaned.split(" ")) {
        const w = raw.trim();
        if (!w || w.length < 2 || STOPWORDS2.has(w)) continue;
        const stem = w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
        out.add(stem);
      }
      return out;
    };
    const richnessScore = (r) => {
      const outcomesCount = r.subtopics.reduce((acc, s) => acc + s.outcomes.length, 0);
      const provScore = r.sourceProvenance === "uploaded_official" ? 100 : r.sourceProvenance === "curated_baseline" ? 20 : 0;
      return outcomesCount * 10 + r.subtopics.length * 4 + provScore + (r.version ?? 1);
    };
    const groups = /* @__PURE__ */ new Map();
    for (const r of this.data.records) {
      if (r.status !== "published" || r.isActive === false) continue;
      const key = `${r.framework}::${r.grade.trim().toLowerCase()}::${r.subject.trim().toLowerCase()}`;
      const list = groups.get(key) ?? [];
      list.push(r);
      groups.set(key, list);
    }
    const pairs = [];
    const deactivatedIds = /* @__PURE__ */ new Set();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const sorted = [...group].sort((a, b) => {
        const diff = richnessScore(b) - richnessScore(a);
        if (diff !== 0) return diff;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
      const kept = [];
      for (const candidate of sorted) {
        const norm = normalizeTitle(candidate.topic);
        const tokens = tokenize(candidate.topic);
        if (!norm) continue;
        let match = null;
        for (const k of kept) {
          if (norm === k.norm) {
            match = { rec: k.rec, reason: "Exact normalized title match" };
            break;
          }
          if (tokens.size >= 1 && k.tokens.size >= 1) {
            let overlap = 0;
            for (const t of tokens) {
              if (k.tokens.has(t)) overlap++;
            }
            const union = (/* @__PURE__ */ new Set([...tokens, ...k.tokens])).size;
            const jaccard = union > 0 ? overlap / union : 0;
            if (jaccard >= 0.8) {
              match = { rec: k.rec, reason: `High topic overlap (${Math.round(jaccard * 100)}%)` };
              break;
            }
            const cCode = normalizeCode(candidate.topicCode);
            const kCode = normalizeCode(k.rec.topicCode);
            if (cCode && kCode && !cCode.startsWith("cdc-") && cCode === kCode && overlap >= 1 && overlap / Math.min(tokens.size, k.tokens.size) >= 0.7) {
              match = { rec: k.rec, reason: `Same topic code (${candidate.topicCode}) with overlapping title` };
              break;
            }
          }
        }
        if (match) {
          deactivatedIds.add(candidate.id);
          pairs.push({
            keptId: match.rec.id,
            keptTopic: match.rec.topic,
            removedId: candidate.id,
            removedTopic: candidate.topic,
            grade: candidate.grade,
            subject: candidate.subject,
            reason: match.reason
          });
        } else {
          kept.push({ rec: candidate, norm, tokens });
        }
      }
    }
    if (deactivatedIds.size > 0) {
      const keptByRemoved = new Map(pairs.map((p) => [p.removedId, p]));
      this.data.records = this.data.records.map((r) => {
        if (!deactivatedIds.has(r.id)) return r;
        const p = keptByRemoved.get(r.id);
        return {
          ...r,
          isActive: false,
          duplicateOfId: p?.keptId,
          duplicateReason: p ? `Near-duplicate of "${p.keptTopic}" (${p.reason})` : r.duplicateReason,
          version: (r.version ?? 1) + 1,
          updatedAt: now
        };
      });
      this.data.version = (this.data.version || 1) + 1;
      this.recordAudit(
        "deactivate",
        `Duplicate cleanup deactivated ${deactivatedIds.size} overlapping topic record(s) while preserving richer copies.`
      );
      this.save();
    }
    return {
      deactivatedCount: deactivatedIds.size,
      pairs
    };
  }
  removeSeedRecords() {
    const before = this.data.records.length;
    this.data.records = this.data.records.filter(
      (r) => r.sourceDocumentId !== "seed-cdc-bank" && r.sourceProvenance !== "template_seed" && r.sourceProvenance !== "curated_baseline"
    );
    this.data.documents = this.data.documents.filter((d) => d.id !== "seed-cdc-bank");
    const removedCount = before - this.data.records.length;
    if (removedCount > 0) {
      this.data.version = (this.data.version || 1) + 1;
      this.recordAudit(
        "delete",
        `Removed ${removedCount} built-in seed topic(s). Only uploaded PDF/DOCX/XLSX and pasted/admin topics remain.`
      );
      this.save();
    }
    return { removedCount, remainingCount: this.data.records.length };
  }
  addPastedTopics(params) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const documentId = `paste-${crypto4.randomBytes(4).toString("hex")}`;
    let addedCount = 0;
    let skippedDuplicates = 0;
    for (const item of params.items) {
      const topic = item.topic.trim();
      const gradeRaw = item.grade.trim();
      const grade = normalizeGradeLabel(gradeRaw) ?? gradeRaw;
      const subject = item.subject.trim();
      if (!topic || !grade || !subject) continue;
      const dup = this.findDuplicate({
        framework: item.framework,
        grade,
        subject,
        topicCode: item.topicCode,
        topic
      });
      if (dup) {
        skippedDuplicates++;
        continue;
      }
      const id = `cur-paste-${slug(subject)}-${crypto4.randomBytes(4).toString("hex")}`;
      const subtopics = (item.subtopics.length > 0 ? item.subtopics : [{ code: item.topicCode ? `${item.topicCode}.1` : "1.1", title: topic, outcomes: [] }]).map((sub, sIdx) => ({
        id: `${id}-s${sIdx + 1}`,
        code: sub.code || `${item.topicCode || "1"}.${sIdx + 1}`,
        title: sub.title.trim() || topic,
        outcomes: (sub.outcomes || []).map((o, oIdx) => ({
          id: `${id}-s${sIdx + 1}-o${oIdx + 1}`,
          code: o.code || `${sub.code || sIdx + 1}.${oIdx + 1}`,
          description: o.description.trim(),
          contentAreas: [],
          skillsValues: [],
          suggestedActivities: [],
          assessmentGuidelines: []
        }))
      }));
      this.data.records.unshift({
        id,
        framework: item.framework,
        educationLevel: inferEducationLevel(grade),
        grade,
        subject,
        term: item.term,
        topicCode: item.topicCode || "",
        topic,
        subtopics,
        competences: Array.isArray(item.competences) ? item.competences.map((c) => String(c || "").trim()).filter(Boolean) : [],
        values: [],
        crossCuttingIssues: [],
        recommendedAids: [],
        sourceDocumentId: documentId,
        sourceReference: item.sourceReference || params.sourceLabel,
        sourceProvenance: "uploaded_official",
        status: params.publishImmediately ? "published" : "draft",
        isActive: true,
        version: 1,
        updatedBy: params.actor || "admin",
        createdAt: now,
        updatedAt: now
      });
      addedCount++;
    }
    if (addedCount > 0) {
      this.data.documents.unshift({
        id: documentId,
        originalFilename: params.sourceLabel,
        storedFilename: "",
        mimeType: "text/plain",
        sizeBytes: 0,
        extractionMethod: "manual",
        extractionStatus: "processed",
        extractionNotes: `Pasted directly into Luta Plan (${addedCount} added, ${skippedDuplicates} duplicates skipped).`,
        extractedCount: addedCount,
        duplicateCount: skippedDuplicates,
        status: params.publishImmediately ? "published" : "pending_review",
        uploadedAt: now,
        uploadedBy: params.actor || "admin"
      });
      this.data.version = (this.data.version || 1) + 1;
      this.recordAudit(
        params.publishImmediately ? "publish" : "upload_extract",
        `Pasted ${addedCount} topic(s) from "${params.sourceLabel}" (${skippedDuplicates} duplicate(s) skipped).`,
        { documentId, actor: params.actor || "admin" }
      );
      this.save();
    }
    return { addedCount, skippedDuplicates, documentId };
  }
};
var curriculumDb = new CurriculumDatabase();
function hashPasscode(passcode, salt) {
  const s = salt ?? crypto4.randomBytes(16).toString("hex");
  const derived = crypto4.scryptSync(passcode, s, 32).toString("hex");
  return `${s}:${derived}`;
}
function verifyHash(passcode, stored) {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derivedHex = crypto4.scryptSync(passcode, salt, 32).toString("hex");
  const a = Buffer.from(derivedHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  if (a.length !== b.length) return false;
  return crypto4.timingSafeEqual(a, b);
}
function timingSafeTextEqual(a, b) {
  const ha = crypto4.createHash("sha256").update(a).digest();
  const hb = crypto4.createHash("sha256").update(b).digest();
  return crypto4.timingSafeEqual(ha, hb);
}
function getAdminAuthStatus() {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
    return { configured: true, mode: "env" };
  }
  if (fs3.existsSync(ADMIN_AUTH_PATH)) {
    return { configured: true, mode: "claimed" };
  }
  return { configured: false, mode: "unclaimed" };
}
function claimAdminPasscode(passcode) {
  const status = getAdminAuthStatus();
  if (status.configured) {
    throw new Error("Administrator access is already configured. Please sign in.");
  }
  if (passcode.trim().length < 6) {
    throw new Error("Administrator passcode must be at least 6 characters.");
  }
  const record = {
    passcodeHash: hashPasscode(passcode.trim()),
    claimedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  atomicWriteJson(ADMIN_AUTH_PATH, record);
  return issueAdminSession("Curriculum Administrator");
}
function verifyAdminLogin(passcode) {
  const clean = passcode.trim();
  if (!clean) return null;
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    if (timingSafeTextEqual(clean, envPass)) {
      return issueAdminSession("Curriculum Administrator");
    }
    return null;
  }
  if (!fs3.existsSync(ADMIN_AUTH_PATH)) {
    return null;
  }
  try {
    const stored = JSON.parse(fs3.readFileSync(ADMIN_AUTH_PATH, "utf-8"));
    if (stored.passcodeHash && verifyHash(clean, stored.passcodeHash)) {
      return issueAdminSession("Curriculum Administrator");
    }
  } catch {
    return null;
  }
  return null;
}
function issueAdminSession(label) {
  const token = crypto4.randomBytes(32).toString("hex");
  sessions.set(token, {
    token,
    label,
    expiresAt: Date.now() + SESSION_TTL_MS2
  });
  return { token };
}
function validateAdminToken(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return session;
}
function revokeAdminToken(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return;
  const token = authHeader.slice(7).trim();
  sessions.delete(token);
}

// server/documentExtractor.ts
import mammoth from "mammoth";
import { extractText as extractPdfText } from "unpdf";
var CHUNK_SIZE_CHARS = 42e3;
var CHUNK_OVERLAP_CHARS = 1800;
var MAX_AI_CHUNKS = 14;
var ALL_SUBJECTS = Array.from(
  /* @__PURE__ */ new Set([
    ...SUBJECTS_BY_LEVEL.Primary,
    ...SUBJECTS_BY_LEVEL["Junior Secondary"],
    ...SUBJECTS_BY_LEVEL["Senior Secondary"]
  ])
);
function normalizeKeyPart(value) {
  return value.toLowerCase().replace(/^\d+(?:\.\d+)*\s*[-–:.]?\s*/, "").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
function normalizeCodeKey(value) {
  return value.toLowerCase().replace(/[^a-z0-9.]/g, "").trim();
}
function dedupeStrings(items) {
  if (!items || items.length === 0) return [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const raw of items) {
    const clean = String(raw ?? "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}
function splitPlanningItems(raw) {
  const clean = String(raw ?? "").trim();
  if (!clean) return [];
  return dedupeStrings(
    clean.split(/\r?\n|;|(?:\s+[•●▪]\s+)/).map((part) => part.replace(/^[-•*●▪]+\s*/, "").trim()).filter((part) => part.length >= 2)
  );
}
function detectTermHeading(text) {
  const m = String(text ?? "").match(/\bterm\s*(1|2|3|i{1,3})\b/i);
  if (!m) return void 0;
  const token = m[1].toLowerCase();
  if (token === "1" || token === "i") return "Term 1";
  if (token === "2" || token === "ii") return "Term 2";
  if (token === "3" || token === "iii") return "Term 3";
  return void 0;
}
function detectEducationLevel(grade, fallbackText = "") {
  const g = `${grade} ${fallbackText}`.toLowerCase();
  if (/\bece\b|early childhood|nursery|reception/.test(g)) return "ECE";
  if (/grade\s*[1-7]\b|primary/.test(g)) return "Primary";
  if (/grade\s*(?:8|9)\b|form\s*[1-2]\b|junior secondary/.test(g)) return "Junior Secondary";
  if (/grade\s*(?:10|11|12)\b|form\s*[3-6]\b|senior secondary|o-level|a-level/.test(g)) {
    return "Senior Secondary";
  }
  return void 0;
}
function scoreHeaderRow(cells) {
  const keywords = [
    "topic",
    "strand",
    "unit",
    "sub-topic",
    "subtopic",
    "sub-strand",
    "outcome",
    "competenc",
    "objective",
    "expected standard",
    "content",
    "knowledge",
    "skill",
    "value",
    "activit",
    "method",
    "assessment",
    "material",
    "aid",
    "resource",
    "grade",
    "form",
    "term",
    "code",
    "cross-cutting"
  ];
  let score = 0;
  for (const cell of cells) {
    const low = cell.toLowerCase().trim();
    if (!low || low.length > 60) continue;
    if (keywords.some((k) => low.includes(k))) score++;
  }
  return score;
}
function decodeHtmlEntities(input) {
  return input.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code) || 32));
}
function parseTableRowsIntoDrafts(params) {
  const { rawRows, sourceName, sheetOrSectionLabel, hints } = params;
  if (rawRows.length < 2) {
    return { structured: [], tableTextLines: [] };
  }
  let headerIdx = 0;
  let bestScore = -1;
  const searchLimit = Math.min(rawRows.length, 10);
  for (let i = 0; i < searchLimit; i++) {
    const sc = scoreHeaderRow(rawRows[i]);
    if (sc > bestScore) {
      bestScore = sc;
      headerIdx = i;
    }
  }
  if (bestScore < 2) {
    headerIdx = 0;
  }
  const headerRow = rawRows[headerIdx];
  const headers = headerRow.map((h, idx) => h.trim() || `Column_${idx + 1}`);
  const tableTextLines = [
    `SECTION: ${sheetOrSectionLabel}`,
    headers.join(" | ")
  ];
  const findCol = (patterns) => headers.findIndex((h) => {
    const hl = h.toLowerCase();
    return patterns.some((p) => hl.includes(p));
  });
  const topicIdx = findCol(["topic", "strand", "module", "theme", "unit title", "unit"]);
  const subIdx = findCol(["sub-topic", "subtopic", "sub topic", "sub-strand", "substrand"]);
  const codeIdx = findCol(["code", "ref", "number", "no."]);
  const outcomeIdx = findCol([
    "specific outcome",
    "learning outcome",
    "outcome",
    "specific competenc",
    "competenc",
    "objective",
    "expected standard"
  ]);
  const contentIdx = findCol(["content", "knowledge"]);
  const skillsIdx = findCol(["skills", "skill"]);
  const valuesIdx = findCol(["values", "value", "attitude"]);
  const actIdx = findCol(["activit", "t/l method", "teaching method", "strategies", "strategy"]);
  const assessIdx = findCol(["assessment", "criteria", "evaluation", "indicator"]);
  const gradeIdx = findCol(["grade", "class", "level", "form"]);
  const subjIdx = findCol(["subject", "learning area"]);
  const fwIdx = findCol(["framework", "curriculum"]);
  const termIdx = findCol(["term"]);
  const matIdx = findCol(["material", "aid", "resource", "tlm"]);
  const ccIdx = findCol(["cross-cutting", "cross cutting", "crosscutting", "emerging"]);
  const grouped = /* @__PURE__ */ new Map();
  let lastTopic = "";
  let lastTopicCode = "";
  let lastSubTopic = "";
  let lastGrade = "";
  let lastSubject = "";
  let lastTerm = void 0;
  let lastFw = void 0;
  for (let r = headerIdx + 1; r < rawRows.length; r++) {
    const cells = rawRows[r];
    if (cells.every((v) => !v.trim())) continue;
    tableTextLines.push(headers.map((_, i) => String(cells[i] ?? "").trim()).join(" | "));
    if (topicIdx === -1) continue;
    const rawTopicCell = String(cells[topicIdx] ?? "").trim();
    const rawSubCell = subIdx >= 0 ? String(cells[subIdx] ?? "").trim() : "";
    const rawGradeCell = gradeIdx >= 0 ? String(cells[gradeIdx] ?? "").trim() : "";
    const rawSubjCell = subjIdx >= 0 ? String(cells[subjIdx] ?? "").trim() : "";
    const rawTermCell = termIdx >= 0 ? String(cells[termIdx] ?? "").trim() : "";
    const rawFwCell = fwIdx >= 0 ? String(cells[fwIdx] ?? "").trim() : "";
    const rawCodeCell = codeIdx >= 0 ? String(cells[codeIdx] ?? "").trim() : "";
    if (rawTopicCell && !rawSubCell && cells.filter((c) => c.trim()).length <= 2) {
      const dividerGrade = parseGradeSectionHeading(rawTopicCell);
      if (dividerGrade) {
        lastGrade = dividerGrade;
        continue;
      }
      const dividerTerm = detectTermHeading(rawTopicCell);
      if (dividerTerm && rawTopicCell.length < 30) {
        lastTerm = dividerTerm;
        continue;
      }
    }
    if (rawGradeCell) lastGrade = detectGrade(rawGradeCell, hints.grade);
    if (rawSubjCell) lastSubject = detectSubject(rawSubjCell, hints.subject);
    if (rawTermCell) lastTerm = detectTermHeading(rawTermCell) ?? lastTerm;
    if (rawFwCell) lastFw = detectFramework(rawFwCell, hints.framework);
    const effectiveTopic = rawTopicCell || lastTopic;
    if (!effectiveTopic) continue;
    if (rawTopicCell) {
      lastTopic = rawTopicCell;
      const codeMatch = rawTopicCell.match(/^(\d+(?:\.\d+)*)\s*[-–:.]?\s*/);
      lastTopicCode = rawCodeCell || (codeMatch ? codeMatch[1] : "");
      if (!rawSubCell) lastSubTopic = "";
    }
    const effectiveCode = rawCodeCell || lastTopicCode;
    const effectiveSub = rawSubCell || lastSubTopic || effectiveTopic;
    if (rawSubCell) lastSubTopic = rawSubCell;
    const rowGrade = lastGrade || detectGrade(`${sourceName} ${sheetOrSectionLabel}`, hints.grade);
    const rowGradeUncertain = !rowGrade;
    const rowSubject = lastSubject || detectSubject(`${sourceName} ${sheetOrSectionLabel}`, hints.subject);
    const rowFw = lastFw || detectFramework(`${sourceName} ${sheetOrSectionLabel}`, hints.framework);
    const rowTerm = lastTerm ?? detectTermHeading(`${sheetOrSectionLabel} ${effectiveTopic}`);
    const rowEduLevel = detectEducationLevel(rowGrade, `${sourceName} ${sheetOrSectionLabel}`);
    const key = `${rowFw}::${rowGrade}::${rowSubject}::${effectiveCode || normalizeKeyPart(effectiveTopic)}`;
    let draft = grouped.get(key);
    if (!draft) {
      draft = {
        framework: rowFw,
        educationLevel: rowEduLevel,
        grade: rowGrade,
        gradeUncertain: rowGradeUncertain,
        subject: rowSubject,
        term: rowTerm,
        topicCode: effectiveCode,
        topic: effectiveTopic,
        subtopics: [],
        competences: [],
        values: [],
        crossCuttingIssues: [],
        recommendedAids: [],
        sourceReference: `${sourceName} (${sheetOrSectionLabel}${effectiveCode ? `, Code ${effectiveCode}` : ""})`
      };
      grouped.set(key, draft);
    }
    if (!draft.term && rowTerm) draft.term = rowTerm;
    if (!draft.educationLevel && rowEduLevel) draft.educationLevel = rowEduLevel;
    const outcomeItems = outcomeIdx >= 0 ? splitPlanningItems(cells[outcomeIdx] ?? "") : [];
    const contentItems = contentIdx >= 0 ? splitPlanningItems(cells[contentIdx] ?? "") : [];
    const skillItems = skillsIdx >= 0 ? splitPlanningItems(cells[skillsIdx] ?? "") : [];
    const valueItems = valuesIdx >= 0 ? splitPlanningItems(cells[valuesIdx] ?? "") : [];
    const activityItems = actIdx >= 0 ? splitPlanningItems(cells[actIdx] ?? "") : [];
    const assessItems = assessIdx >= 0 ? splitPlanningItems(cells[assessIdx] ?? "") : [];
    const aidItems = matIdx >= 0 ? splitPlanningItems(cells[matIdx] ?? "") : [];
    const ccItems = ccIdx >= 0 ? splitPlanningItems(cells[ccIdx] ?? "") : [];
    draft.recommendedAids = dedupeStrings([...draft.recommendedAids ?? [], ...aidItems]);
    draft.values = dedupeStrings([...draft.values ?? [], ...valueItems]);
    draft.crossCuttingIssues = dedupeStrings([...draft.crossCuttingIssues ?? [], ...ccItems]);
    draft.competences = dedupeStrings([...draft.competences ?? [], ...skillItems]);
    let sub = draft.subtopics.find(
      (s) => s.title.toLowerCase() === effectiveSub.toLowerCase()
    );
    if (!sub) {
      sub = {
        code: effectiveCode ? `${effectiveCode}.${draft.subtopics.length + 1}` : "",
        title: effectiveSub,
        outcomes: []
      };
      draft.subtopics.push(sub);
    }
    const combinedSkillsValues = dedupeStrings([...skillItems, ...valueItems]);
    if (outcomeItems.length > 0) {
      for (const desc of outcomeItems) {
        if (!sub.outcomes.some((o) => o.description.toLowerCase() === desc.toLowerCase())) {
          sub.outcomes.push({
            code: sub.code ? `${sub.code}.${sub.outcomes.length + 1}` : "",
            description: desc,
            contentAreas: contentItems,
            skillsValues: combinedSkillsValues,
            suggestedActivities: activityItems,
            assessmentGuidelines: assessItems
          });
        }
      }
    } else if (contentItems.length > 0 || combinedSkillsValues.length > 0 || activityItems.length > 0 || assessItems.length > 0) {
      const existingOut = sub.outcomes[0];
      if (existingOut) {
        existingOut.contentAreas = dedupeStrings([
          ...existingOut.contentAreas ?? [],
          ...contentItems
        ]);
        existingOut.skillsValues = dedupeStrings([
          ...existingOut.skillsValues ?? [],
          ...combinedSkillsValues
        ]);
        existingOut.suggestedActivities = dedupeStrings([
          ...existingOut.suggestedActivities ?? [],
          ...activityItems
        ]);
        existingOut.assessmentGuidelines = dedupeStrings([
          ...existingOut.assessmentGuidelines ?? [],
          ...assessItems
        ]);
      } else {
        sub.outcomes.push({
          code: sub.code ? `${sub.code}.1` : "",
          description: contentItems[0] || effectiveSub,
          contentAreas: contentItems,
          skillsValues: combinedSkillsValues,
          suggestedActivities: activityItems,
          assessmentGuidelines: assessItems
        });
      }
    }
  }
  return { structured: Array.from(grouped.values()), tableTextLines };
}
function summarizeExtractionDetails(records) {
  let subtopics = 0;
  let outcomes = 0;
  let contentCount = 0;
  let activitiesCount = 0;
  let skillsValuesCount = 0;
  let aidsCount = 0;
  const terms = /* @__PURE__ */ new Set();
  for (const r of records) {
    if (r.term) terms.add(r.term);
    aidsCount += r.recommendedAids?.length ?? 0;
    skillsValuesCount += (r.values?.length ?? 0) + (r.competences?.length ?? 0);
    for (const s of r.subtopics ?? []) {
      subtopics++;
      for (const o of s.outcomes ?? []) {
        outcomes++;
        contentCount += o.contentAreas?.length ?? 0;
        activitiesCount += o.suggestedActivities?.length ?? 0;
        skillsValuesCount += o.skillsValues?.length ?? 0;
      }
    }
  }
  const bits = [`${subtopics} sub-topic(s)`, `${outcomes} outcome(s)/competence(s)`];
  if (contentCount > 0) bits.push(`${contentCount} content item(s)`);
  if (skillsValuesCount > 0) bits.push(`${skillsValuesCount} skill/value tag(s)`);
  if (activitiesCount > 0) bits.push(`${activitiesCount} activity note(s)`);
  if (aidsCount > 0) bits.push(`${aidsCount} teaching aid(s)`);
  if (terms.size > 0) bits.push(`terms: ${Array.from(terms).sort().join(", ")}`);
  return bits.join(", ");
}
function parseDocxHtmlTables(html, filename, hints) {
  const tableMatches = html.match(/<table\b[\s\S]*?<\/table>/gi) ?? [];
  const allStructured = [];
  const tableTextParts = [];
  tableMatches.forEach((tableHtml, tIdx) => {
    const rowMatches = tableHtml.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
    const rawRows = [];
    for (const tr of rowMatches) {
      const cellMatches = tr.match(/<(?:td|th)\b[\s\S]*?<\/(?:td|th)>/gi) ?? [];
      const cells = cellMatches.map(
        (cell) => decodeHtmlEntities(
          cell.replace(/<\/?(?:p|div|li|br)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, "")
        ).replace(/[ \t]+/g, " ").replace(/\n\s*\n/g, "\n").trim()
      );
      if (cells.some((c) => c.length > 0)) {
        rawRows.push(cells);
      }
    }
    if (rawRows.length < 2) return;
    const { structured, tableTextLines } = parseTableRowsIntoDrafts({
      rawRows,
      sourceName: filename,
      sheetOrSectionLabel: `Table ${tIdx + 1}`,
      hints
    });
    if (tableTextLines.length > 0) tableTextParts.push(tableTextLines.join("\n"));
    if (structured.length > 0) allStructured.push(...structured);
  });
  return {
    structured: mergeDraftRecords(allStructured),
    tableTextParts
  };
}
function mergeDraftRecords(list) {
  const byKey = /* @__PURE__ */ new Map();
  const order = [];
  for (const draft of list) {
    const topicTitle = draft.topic.trim();
    if (!topicTitle) continue;
    const codeKey = normalizeCodeKey(draft.topicCode);
    const titleKey = normalizeKeyPart(topicTitle);
    const fw = draft.framework === "OBC" ? "OBC" : "CBC";
    const gradeKey = draft.grade.trim().toLowerCase();
    const subjKey = draft.subject.trim().toLowerCase();
    const key = `${fw}::${gradeKey}::${subjKey}::${codeKey || titleKey}`;
    const existing = byKey.get(key);
    if (!existing) {
      const cloned = {
        ...draft,
        framework: fw,
        topic: topicTitle,
        topicCode: draft.topicCode.trim(),
        competences: dedupeStrings(draft.competences),
        values: dedupeStrings(draft.values),
        crossCuttingIssues: dedupeStrings(draft.crossCuttingIssues),
        recommendedAids: dedupeStrings(draft.recommendedAids),
        subtopics: (draft.subtopics ?? []).map((s) => ({
          code: s.code?.trim() || "",
          title: s.title?.trim() || topicTitle,
          outcomes: (s.outcomes ?? []).filter((o) => o && o.description && o.description.trim()).map((o) => ({
            code: o.code?.trim() || "",
            description: o.description.trim(),
            contentAreas: dedupeStrings(o.contentAreas),
            skillsValues: dedupeStrings(o.skillsValues),
            suggestedActivities: dedupeStrings(o.suggestedActivities),
            assessmentGuidelines: dedupeStrings(o.assessmentGuidelines)
          }))
        }))
      };
      byKey.set(key, cloned);
      order.push(key);
      continue;
    }
    if (!existing.topicCode && draft.topicCode) {
      existing.topicCode = draft.topicCode.trim();
    }
    if (!existing.term && draft.term) {
      existing.term = draft.term;
    }
    if (!existing.educationLevel && draft.educationLevel) {
      existing.educationLevel = draft.educationLevel;
    }
    if (topicTitle.length > existing.topic.length && !existing.topic.includes("\u2014")) {
      existing.topic = topicTitle;
    }
    existing.competences = dedupeStrings([...existing.competences ?? [], ...draft.competences ?? []]);
    existing.values = dedupeStrings([...existing.values ?? [], ...draft.values ?? []]);
    existing.crossCuttingIssues = dedupeStrings([
      ...existing.crossCuttingIssues ?? [],
      ...draft.crossCuttingIssues ?? []
    ]);
    existing.recommendedAids = dedupeStrings([
      ...existing.recommendedAids ?? [],
      ...draft.recommendedAids ?? []
    ]);
    for (const sub of draft.subtopics ?? []) {
      const subTitle = sub.title?.trim() || existing.topic;
      const subCode = normalizeCodeKey(sub.code || "");
      const subNormTitle = normalizeKeyPart(subTitle);
      let targetSub = existing.subtopics.find(
        (s) => subCode && normalizeCodeKey(s.code) === subCode || subNormTitle && normalizeKeyPart(s.title) === subNormTitle
      );
      if (!targetSub) {
        targetSub = {
          code: sub.code?.trim() || "",
          title: subTitle,
          outcomes: []
        };
        existing.subtopics.push(targetSub);
      }
      for (const out of sub.outcomes ?? []) {
        const desc = out.description?.trim() || "";
        if (!desc) continue;
        const outCode = normalizeCodeKey(out.code || "");
        const outNormDesc = desc.toLowerCase();
        const existingOut = targetSub.outcomes.find(
          (o) => outCode && normalizeCodeKey(o.code) === outCode || o.description.trim().toLowerCase() === outNormDesc
        );
        if (!existingOut) {
          targetSub.outcomes.push({
            code: out.code?.trim() || "",
            description: desc,
            contentAreas: dedupeStrings(out.contentAreas),
            skillsValues: dedupeStrings(out.skillsValues),
            suggestedActivities: dedupeStrings(out.suggestedActivities),
            assessmentGuidelines: dedupeStrings(out.assessmentGuidelines)
          });
        } else {
          existingOut.contentAreas = dedupeStrings([
            ...existingOut.contentAreas ?? [],
            ...out.contentAreas ?? []
          ]);
          existingOut.skillsValues = dedupeStrings([
            ...existingOut.skillsValues ?? [],
            ...out.skillsValues ?? []
          ]);
          existingOut.suggestedActivities = dedupeStrings([
            ...existingOut.suggestedActivities ?? [],
            ...out.suggestedActivities ?? []
          ]);
          existingOut.assessmentGuidelines = dedupeStrings([
            ...existingOut.assessmentGuidelines ?? [],
            ...out.assessmentGuidelines ?? []
          ]);
        }
      }
    }
  }
  return order.map((k) => byKey.get(k));
}
function splitTextIntoChunks(text) {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= CHUNK_SIZE_CHARS) return [clean];
  const chunks = [];
  let cursor = 0;
  while (cursor < clean.length && chunks.length < MAX_AI_CHUNKS) {
    const endLimit = Math.min(clean.length, cursor + CHUNK_SIZE_CHARS);
    let cut = endLimit;
    if (endLimit < clean.length) {
      const windowStart = Math.max(cursor + Math.floor(CHUNK_SIZE_CHARS * 0.7), cursor);
      const newlineIdx = clean.lastIndexOf("\n", endLimit);
      if (newlineIdx > windowStart) {
        cut = newlineIdx;
      }
    }
    const piece = clean.slice(cursor, cut).trim();
    if (piece.length > 0) chunks.push(piece);
    if (cut >= clean.length) break;
    cursor = Math.max(cut - CHUNK_OVERLAP_CHARS, cursor + 1);
  }
  return chunks;
}
var CANONICAL_GRADES = ZAMBIAN_GRADES.map((g) => g.label);
function parseGradeSectionHeading(line) {
  const clean = line.replace(/\s+/g, " ").trim();
  if (clean.length < 3 || clean.length > 90) return null;
  if (/^(?:grade\s*\d{1,2}|form\s*[1-6]|ece\b|early\s+childhood)\b/i.test(clean) && !/\b(?:will|should|shall|learners|pupils|students|have|are|were|in\s+the\s+previous|from\s+grade)\b/i.test(
    clean
  )) {
    return normalizeGradeLabel(clean);
  }
  const prefixed = clean.match(
    /^(?:section|level|part|term\s*\d)\s*[-–:|/]?\s*((?:grade\s*\d{1,2}|form\s*[1-6]|ece\b)[^.]{0,40})$/i
  );
  if (prefixed) {
    return normalizeGradeLabel(prefixed[1]);
  }
  return null;
}
function detectLastGradeHeading(text) {
  let last = null;
  for (const line of text.split(/\r?\n/)) {
    const detected = parseGradeSectionHeading(line);
    if (detected) last = detected;
  }
  return last;
}
function summarizeGrades(records) {
  const gradeSet = /* @__PURE__ */ new Set();
  let gradeUncertainCount = 0;
  for (const rec of records) {
    if (rec.gradeUncertain || !rec.grade) {
      gradeUncertainCount++;
    } else {
      gradeSet.add(rec.grade);
    }
  }
  const order = new Map(CANONICAL_GRADES.map((g, idx) => [g, idx]));
  const detectedGrades = Array.from(gradeSet).sort(
    (a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99)
  );
  return { detectedGrades, gradeUncertainCount };
}
function detectGrade(text, hint) {
  if (hint && hint.trim()) return normalizeGradeLabel(hint) ?? hint.trim();
  return normalizeGradeLabel(text) ?? "";
}
function detectSubject(text, hint) {
  if (hint && hint.trim()) return hint.trim();
  const low = text.toLowerCase();
  const sorted = [...ALL_SUBJECTS].sort((a, b) => b.length - a.length);
  for (const subj of sorted) {
    if (low.includes(subj.toLowerCase())) return subj;
  }
  if (low.includes("math")) return "Mathematics";
  if (low.includes("english")) return "English Language";
  if (low.includes("science")) return "Integrated Science";
  if (low.includes("social")) return "Social Studies";
  if (low.includes("civic")) return "Civic Education";
  if (low.includes("home eco")) return "Home Economics";
  if (low.includes("ict") || low.includes("computer")) return "Computer Studies";
  return "General Syllabus";
}
function detectFramework(text, hint) {
  if (hint === "CBC" || hint === "OBC") return hint;
  const low = text.toLowerCase();
  if (low.includes("outcome-based") || low.includes("outcome based") || /\bobc\b/.test(low)) {
    return "OBC";
  }
  return "CBC";
}
function excelCellToText(value) {
  if (value === null || value === void 0) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value).trim();
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? "").join("").trim();
    }
    if ("result" in value && value.result !== void 0 && value.result !== null) {
      return String(value.result).trim();
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text.trim();
    }
    if ("formula" in value) {
      return "";
    }
  }
  return "";
}
async function parseSpreadsheetBuffer(buffer, filename, hints) {
  let excelModule;
  try {
    excelModule = await import("exceljs");
  } catch {
    throw new Error(
      "Excel (.xlsx) reading support is not installed on this server (missing exceljs). Save the file as CSV/JSON, install exceljs@4.4.0 on the host, or copy rows into Paste Topics."
    );
  }
  const ExcelJSLib = excelModule.default ?? excelModule;
  const wb = new ExcelJSLib.Workbook();
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  await wb.xlsx.load(arrayBuffer);
  const textParts = [];
  const grouped = /* @__PURE__ */ new Map();
  for (const worksheet of wb.worksheets) {
    const sheetName = worksheet.name;
    const rawRows = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const cells = [];
      const maxCol = Math.max(row.cellCount, 0);
      for (let c = 1; c <= maxCol; c++) {
        cells.push(excelCellToText(row.getCell(c).value));
      }
      if (cells.some((v) => v.length > 0)) {
        rawRows.push(cells);
      }
    });
    if (rawRows.length === 0) continue;
    const { structured, tableTextLines } = parseTableRowsIntoDrafts({
      rawRows,
      sourceName: filename,
      sheetOrSectionLabel: sheetName,
      hints
    });
    if (tableTextLines.length > 0) {
      textParts.push(...tableTextLines);
    } else {
      textParts.push(`SHEET: ${sheetName}`);
      for (const r of rawRows) {
        textParts.push(r.join(" | "));
      }
    }
    for (const draft of structured) {
      const k = `${draft.framework}::${draft.grade}::${draft.subject}::${draft.topicCode || normalizeKeyPart(draft.topic)}`;
      grouped.set(k, draft);
    }
  }
  return {
    text: textParts.join("\n"),
    structured: mergeDraftRecords(Array.from(grouped.values()))
  };
}
function parsePlainTextDeterministic(text, filename, hints) {
  const framework = detectFramework(`${filename}
${text.slice(0, 3e3)}`, hints.framework);
  const subject = detectSubject(`${filename}
${text.slice(0, 3e3)}`, hints.subject);
  const multiGrade = Boolean(hints.extractAllGrades);
  const filenameGrade = normalizeGradeLabel(filename);
  const hintGrade = hints.grade ? normalizeGradeLabel(hints.grade) ?? hints.grade.trim() : null;
  let currentGrade = multiGrade ? filenameGrade : hintGrade ?? normalizeGradeLabel(text.slice(0, 2e3));
  let currentTerm = detectTermHeading(filename) ?? detectTermHeading(text.slice(0, 1e3));
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length >= 3 && l.length <= 360);
  const drafts = [];
  let currentTopic = null;
  let currentSub = null;
  let activeListSection = null;
  const ensureCurrentSub = () => {
    if (!currentTopic) return null;
    if (!currentSub) {
      currentSub = {
        code: currentTopic.topicCode ? `${currentTopic.topicCode}.1` : "",
        title: currentTopic.topic,
        outcomes: []
      };
      currentTopic.subtopics.push(currentSub);
    }
    return currentSub;
  };
  const ensureTargetOutcome = () => {
    const sub = ensureCurrentSub();
    if (!sub) return null;
    if (sub.outcomes.length === 0) {
      sub.outcomes.push({
        code: sub.code ? `${sub.code}.1` : "",
        description: sub.title,
        contentAreas: [],
        skillsValues: [],
        suggestedActivities: [],
        assessmentGuidelines: []
      });
    }
    return sub.outcomes[sub.outcomes.length - 1];
  };
  const pushOutcomeText = (descRaw, code = "") => {
    const sub = ensureCurrentSub();
    if (!sub) return;
    const desc = descRaw.replace(/^[-•*●▪]+\s*/, "").trim();
    if (desc.length < 4) return;
    if (!sub.outcomes.some((o) => o.description.toLowerCase() === desc.toLowerCase())) {
      sub.outcomes.push({
        code: code || (sub.code ? `${sub.code}.${sub.outcomes.length + 1}` : ""),
        description: desc,
        contentAreas: [],
        skillsValues: [],
        suggestedActivities: [],
        assessmentGuidelines: []
      });
    }
  };
  const pushPlanningDetail = (section, raw) => {
    if (!currentTopic) return;
    const clean = raw.replace(/^[-•*●▪]+\s*/, "").trim();
    if (clean.length < 2) return;
    if (section === "outcome") {
      pushOutcomeText(clean);
      return;
    }
    if (section === "competence") {
      currentTopic.competences = dedupeStrings([...currentTopic.competences ?? [], clean]);
      if (framework === "CBC") pushOutcomeText(clean);
      return;
    }
    if (section === "values") {
      currentTopic.values = dedupeStrings([...currentTopic.values ?? [], clean]);
      const out2 = ensureTargetOutcome();
      if (out2) out2.skillsValues = dedupeStrings([...out2.skillsValues ?? [], clean]);
      return;
    }
    if (section === "crosscutting") {
      currentTopic.crossCuttingIssues = dedupeStrings([
        ...currentTopic.crossCuttingIssues ?? [],
        clean
      ]);
      return;
    }
    if (section === "aids") {
      currentTopic.recommendedAids = dedupeStrings([...currentTopic.recommendedAids ?? [], clean]);
      return;
    }
    const out = ensureTargetOutcome();
    if (!out) return;
    if (section === "content") {
      out.contentAreas = dedupeStrings([...out.contentAreas ?? [], clean]);
    } else if (section === "skills") {
      currentTopic.competences = dedupeStrings([...currentTopic.competences ?? [], clean]);
      out.skillsValues = dedupeStrings([...out.skillsValues ?? [], clean]);
    } else if (section === "activity") {
      out.suggestedActivities = dedupeStrings([...out.suggestedActivities ?? [], clean]);
    } else if (section === "assessment") {
      out.assessmentGuidelines = dedupeStrings([...out.assessmentGuidelines ?? [], clean]);
    }
  };
  const OUTCOME_HEADING_RE = /^(?:specific\s+(?:learning\s+)?outcomes?|learning\s+outcomes?|instructional\s+objectives?|specific\s+objectives?|objectives?|expected\s+standards?|outcomes?)\s*[:–-]\s*(.*)$/i;
  const OUTCOME_SOLO_RE = /^(?:specific\s+(?:learning\s+)?outcomes?|learning\s+outcomes?|instructional\s+objectives?|specific\s+objectives?|expected\s+standards?)$/i;
  const COMPETENCE_HEADING_RE = /^(?:specific\s+competenc(?:e|ies)|core\s+competenc(?:e|ies)|competenc(?:e|ies))\s*[:–-]?\s*(.*)$/i;
  const SECTION_PATTERNS = [
    { section: "content", re: /^(?:content(?:\s+areas?)?|knowledge(?:\s+and\s+concepts?)?|key\s+concepts?)\s*[:–-]?\s*(.*)$/i },
    { section: "skills", re: /^(?:skills(?:\s+and\s+processes?)?|process\s+skills)\s*[:–-]?\s*(.*)$/i },
    { section: "values", re: /^(?:values(?:\s+and\s+attitudes?)?|attitudes?(?:\s+and\s+values?)?|skills\s*[&/]\s*values)\s*[:–-]?\s*(.*)$/i },
    { section: "activity", re: /^(?:suggested\s+activities|learning\s+activities|t\/l\s+(?:activities|methods)|teaching\s+(?:and\s+learning\s+)?(?:activities|methods|strategies)|activities)\s*[:–-]?\s*(.*)$/i },
    { section: "assessment", re: /^(?:assessment(?:\s+(?:guidelines?|criteria|methods?|standards?))?|evaluation)\s*[:–-]?\s*(.*)$/i },
    { section: "aids", re: /^(?:teaching\s+(?:and\s+learning\s+)?(?:aids|materials|resources)|recommended\s+(?:aids|materials|resources)|materials|tlms?|resources)\s*[:–-]?\s*(.*)$/i },
    { section: "crosscutting", re: /^(?:cross[- ]cutting\s+(?:issues?|themes?)|emerging\s+issues?)\s*[:–-]?\s*(.*)$/i }
  ];
  const BULLET_LINE_RE = /^(?:[-•*●▪]+|\d+\)|[a-z]\))\s+(.{3,320})$/i;
  const TOC_LINE_RE = /\.{3,}\s*\d+\s*$/;
  for (const line of lines) {
    if (TOC_LINE_RE.test(line)) continue;
    const headingGrade = parseGradeSectionHeading(line);
    if (headingGrade) {
      currentGrade = headingGrade;
      activeListSection = null;
      continue;
    }
    if (/^term\s*(?:1|2|3|i{1,3})\b/i.test(line) && line.length <= 45) {
      const detectedTerm = detectTermHeading(line);
      if (detectedTerm) {
        currentTerm = detectedTerm;
        if (currentTopic && !currentTopic.term) currentTopic.term = detectedTerm;
        continue;
      }
    }
    const resolvedGrade = currentGrade || (!multiGrade ? hintGrade || "" : "");
    const isGradeUncertain = !resolvedGrade;
    const resolvedEduLevel = detectEducationLevel(resolvedGrade, filename);
    const labeledTopic = line.match(
      /^(?:TOPIC|UNIT|MODULE|STRAND|THEME)\s+(\d+(?:\.\d+)*|[IVX]+)\s*[:–-]\s*(.{3,160})$/i
    );
    if (labeledTopic) {
      if (currentTopic) drafts.push(currentTopic);
      currentTopic = {
        framework,
        educationLevel: resolvedEduLevel,
        grade: resolvedGrade,
        gradeUncertain: isGradeUncertain,
        subject,
        term: currentTerm,
        topicCode: labeledTopic[1],
        topic: `${labeledTopic[1]} ${labeledTopic[2].trim()}`,
        subtopics: [],
        competences: [],
        values: [],
        crossCuttingIssues: [],
        recommendedAids: [],
        sourceReference: `${filename} \u2014 Code ${labeledTopic[1]}`
      };
      currentSub = null;
      activeListSection = null;
      continue;
    }
    const topicMatch = line.match(/^(\d+\.\d+)\s*[-–:]?\s*([A-Z][^\d].{2,140})$/);
    if (topicMatch && !/^\d+\.\d+\.\d+/.test(line)) {
      const cleanedTitle = topicMatch[2].replace(TOC_LINE_RE, "").trim();
      if (cleanedTitle.length >= 3) {
        if (currentTopic) drafts.push(currentTopic);
        currentTopic = {
          framework,
          educationLevel: resolvedEduLevel,
          grade: resolvedGrade,
          gradeUncertain: isGradeUncertain,
          subject,
          term: currentTerm,
          topicCode: topicMatch[1],
          topic: `${topicMatch[1]} ${cleanedTitle}`,
          subtopics: [],
          competences: [],
          values: [],
          crossCuttingIssues: [],
          recommendedAids: [],
          sourceReference: `${filename} \u2014 Code ${topicMatch[1]}`
        };
        currentSub = null;
        activeListSection = null;
        continue;
      }
    }
    const subMatch = line.match(/^(\d+\.\d+\.\d+)\s*[-–:]?\s*(.{3,180})$/);
    if (subMatch && !/^\d+\.\d+\.\d+\.\d+/.test(line) && currentTopic) {
      const cleanedSub = subMatch[2].replace(TOC_LINE_RE, "").trim();
      if (cleanedSub.length >= 3) {
        currentSub = {
          code: subMatch[1],
          title: `${subMatch[1]} ${cleanedSub}`,
          outcomes: []
        };
        currentTopic.subtopics.push(currentSub);
        activeListSection = null;
        continue;
      }
    }
    const outMatch = line.match(/^(\d+\.\d+\.\d+\.\d+)\s*[-–:]?\s*(.{5,320})$/);
    if (outMatch && currentTopic) {
      pushOutcomeText(`${outMatch[1]} ${outMatch[2].trim()}`, outMatch[1]);
      activeListSection = "outcome";
      continue;
    }
    if (currentTopic) {
      const compMatch = line.match(COMPETENCE_HEADING_RE);
      if (compMatch) {
        activeListSection = "competence";
        const inlineVal = compMatch[1].trim();
        if (inlineVal) {
          for (const part of splitPlanningItems(inlineVal)) pushPlanningDetail("competence", part);
        }
        continue;
      }
      const objMatch = line.match(OUTCOME_HEADING_RE);
      if (objMatch || OUTCOME_SOLO_RE.test(line)) {
        activeListSection = "outcome";
        const inlineVal = objMatch ? objMatch[1].trim() : "";
        if (inlineVal) {
          for (const part of splitPlanningItems(inlineVal)) pushPlanningDetail("outcome", part);
        }
        continue;
      }
      let matchedSection = false;
      for (const sp of SECTION_PATTERNS) {
        const sm = line.match(sp.re);
        if (sm) {
          activeListSection = sp.section;
          const inlineVal = sm[1].trim();
          if (inlineVal) {
            for (const part of splitPlanningItems(inlineVal)) pushPlanningDetail(sp.section, part);
          }
          matchedSection = true;
          break;
        }
      }
      if (matchedSection) continue;
      if (activeListSection) {
        const bulletMatch = line.match(BULLET_LINE_RE);
        if (bulletMatch) {
          pushPlanningDetail(activeListSection, bulletMatch[1]);
          continue;
        }
        if ((activeListSection === "outcome" || activeListSection === "competence") && /^(?:learners|pupils|students|identify|describe|explain|calculate|solve|demonstrate|compare|apply|analyse|analyze|classify|draw|write|read|state|list|construct|measure|evaluate)\b/i.test(
          line
        )) {
          pushPlanningDetail(activeListSection, line);
          continue;
        }
      }
    }
  }
  if (currentTopic) drafts.push(currentTopic);
  return mergeDraftRecords(drafts);
}
var EXTRACTION_JSON_SCHEMA = {
  type: "object",
  properties: {
    records: {
      type: "array",
      items: {
        type: "object",
        properties: {
          framework: { type: "string", description: 'Must be "CBC" or "OBC"' },
          grade: { type: "string" },
          subject: { type: "string" },
          topicCode: { type: "string" },
          topic: { type: "string" },
          competences: { type: "array", items: { type: "string" } },
          values: { type: "array", items: { type: "string" } },
          crossCuttingIssues: { type: "array", items: { type: "string" } },
          recommendedAids: { type: "array", items: { type: "string" } },
          subtopics: {
            type: "array",
            items: {
              type: "object",
              properties: {
                code: { type: "string" },
                title: { type: "string" },
                outcomes: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      code: { type: "string" },
                      description: { type: "string" },
                      contentAreas: { type: "array", items: { type: "string" } },
                      skillsValues: { type: "array", items: { type: "string" } },
                      suggestedActivities: { type: "array", items: { type: "string" } },
                      assessmentGuidelines: { type: "array", items: { type: "string" } }
                    },
                    required: [
                      "code",
                      "description",
                      "contentAreas",
                      "skillsValues",
                      "suggestedActivities",
                      "assessmentGuidelines"
                    ]
                  }
                }
              },
              required: ["code", "title", "outcomes"]
            }
          }
        },
        required: [
          "framework",
          "grade",
          "subject",
          "topicCode",
          "topic",
          "competences",
          "values",
          "crossCuttingIssues",
          "recommendedAids",
          "subtopics"
        ]
      }
    }
  },
  required: ["records"]
};
var AI_SCAN_TIMEOUT_MS = 45e3;
var AI_CHUNK_TIMEOUT_MS = 3e4;
var AI_TOTAL_BUDGET_MS = 55e3;
var AI_CHUNK_CONCURRENCY = 3;
function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1e3)}s`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}
function classifyAiError(err) {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const upper = raw.toUpperCase();
  if (upper.includes("API_KEY_INVALID") || upper.includes("API KEY NOT VALID") || upper.includes("INVALID_API_KEY") || upper.includes("PERMISSION_DENIED") || /\b401\b/.test(raw) || /\b403\b/.test(raw)) {
    return {
      fatal: true,
      reason: "GEMINI_API_KEY is invalid or lacks permission \u2014 check server environment settings"
    };
  }
  if (upper.includes("NOT_FOUND") || /\b404\b/.test(raw)) {
    return {
      fatal: true,
      reason: "Configured AI model was not found on this API key"
    };
  }
  if (upper.includes("RESOURCE_EXHAUSTED") || /\b429\b/.test(raw)) {
    return {
      fatal: true,
      reason: "AI rate limit or quota exceeded (HTTP 429) \u2014 wait briefly or use Paste Topics"
    };
  }
  if (upper.includes("UNAVAILABLE") || upper.includes("OVERLOADED") || /\b503\b/.test(raw)) {
    return {
      fatal: false,
      reason: "AI service was temporarily busy (HTTP 503)"
    };
  }
  if (upper.includes("TIMED OUT") || upper.includes("TIMEOUT")) {
    return {
      fatal: false,
      reason: "AI reading timed out \u2014 try splitting large PDFs into smaller files"
    };
  }
  return { fatal: false, reason: raw.slice(0, 140) || "AI extraction error" };
}
async function extractCurriculumFromUpload(params) {
  const {
    buffer,
    originalFilename,
    frameworkHint,
    gradeHint,
    subjectHint,
    extractAllGrades = false,
    ai,
    modelName,
    withRetry: withRetry2
  } = params;
  const ext = originalFilename.toLowerCase().split(".").pop() || "";
  const hints = {
    framework: frameworkHint,
    grade: gradeHint,
    subject: subjectHint,
    extractAllGrades
  };
  let extractedText = "";
  let tableStructured = [];
  try {
    if (ext === "docx") {
      const [rawRes, htmlRes] = await Promise.all([
        mammoth.extractRawText({ buffer }),
        mammoth.convertToHtml({ buffer })
      ]);
      const parsedTables = parseDocxHtmlTables(htmlRes.value || "", originalFilename, hints);
      tableStructured = parsedTables.structured;
      const rawText = (rawRes.value || "").trim();
      extractedText = parsedTables.tableTextParts.length > 0 ? `${parsedTables.tableTextParts.join("\n\n")}

${rawText}`.trim() : rawText;
    } else if (ext === "xlsx") {
      const parsed = await parseSpreadsheetBuffer(buffer, originalFilename, hints);
      extractedText = parsed.text;
      tableStructured = parsed.structured;
    } else if (ext === "pdf") {
      const parsed = await extractPdfText(new Uint8Array(buffer));
      extractedText = Array.isArray(parsed.text) ? parsed.text.join("\n").trim() : String(parsed.text || "").trim();
    } else {
      return {
        records: [],
        extractionMethod: "deterministic",
        extractionStatus: "failed",
        extractionNotes: "Unsupported file format. Please upload PDF, DOCX, or XLSX."
      };
    }
  } catch (err) {
    console.error("Local file parsing error:", err);
    if (ext !== "pdf" || !ai) {
      const detail = err instanceof Error ? err.message : "Unknown error";
      const friendly = /exceljs/i.test(detail) ? detail : /password|encrypt/i.test(detail) ? `This ${ext.toUpperCase()} file appears to be password-protected. Unlock it and upload again.` : `Could not read this ${ext.toUpperCase()} file (${detail}). Check it is not corrupted, save as DOCX/PDF with selectable text, or use Paste Topics.`;
      return {
        records: [],
        extractionMethod: "deterministic",
        extractionStatus: "failed",
        extractionNotes: friendly
      };
    }
  }
  if ((ext === "xlsx" || ext === "docx") && tableStructured.length > 0) {
    const { detectedGrades, gradeUncertainCount } = summarizeGrades(tableStructured);
    const details = summarizeExtractionDetails(tableStructured);
    const sourceLabel = ext === "xlsx" ? "spreadsheet rows" : "Word syllabus table(s)";
    return {
      records: tableStructured,
      extractionMethod: "deterministic",
      extractionStatus: "processed",
      detectedGrades,
      gradeUncertainCount,
      extractionNotes: `Extracted ${tableStructured.length} topic record(s) directly from ${sourceLabel} (${details})${detectedGrades.length ? ` across ${detectedGrades.join(", ")}` : ""}. Review before publishing.`
    };
  }
  const canonicalGradesList = CANONICAL_GRADES.join(", ");
  let aiErrorNote = "";
  if (ai) {
    const gradeInstruction = extractAllGrades ? [
      `MULTI-GRADE SYLLABUS MODE: Extract EVERY grade/form covered in this document \u2014 do NOT skip or drop any grade.`,
      `Tag EVERY topic with the EXACT grade/form heading it appears under, using ONLY these canonical labels: ${canonicalGradesList}.`,
      `If a topic genuinely has NO identifiable grade or form section (even using any carried-over active grade), leave "grade" as an empty string "" so it can be flagged for manual review instead of guessed.`
    ].join("\n") : gradeHint ? `Focus grade: ${normalizeGradeLabel(gradeHint) ?? gradeHint} (skip other grades if this document covers multiple grades).` : `Preserve exact grade/form labels using ONLY canonical labels: ${canonicalGradesList}. If a topic has no identifiable grade/form, leave "grade" blank ("").`;
    const baseHeader = [
      `You are a Zambian Ministry of Education / Curriculum Development Centre (CDC) syllabus parser.`,
      `Extract EVERY official curriculum topic, subtopic, code, objective, specific learning outcome, expected standard, specific competence, core competence, content area, skill/value, suggested activity, and assessment guideline explicitly present in the supplied document section ("${originalFilename}").`,
      `OBJECTIVES & COMPETENCES RULE: For OBC documents, capture EVERY Objective and Specific Learning Outcome inside subtopics[].outcomes[].description (and key objectives in competences[] if listed at topic level). For CBC documents, capture EVERY Specific Competence and Expected Standard inside subtopics[].outcomes[].description AND list all Core/Specific Competences in competences[]. Never skip or drop objectives or competences.`,
      `CRITICAL: Do NOT stop early, summarize, or omit topics. NEVER invent, fabricate, or hallucinate topics, codes, or outcomes not present in the document. If a field is not stated, leave the array empty or string blank.`,
      frameworkHint ? `Framework: MUST use "${frameworkHint}".` : `Identify CBC or OBC from the document.`,
      gradeInstruction,
      subjectHint ? `Subject hint: ${subjectHint}.` : `Identify subject from the document.`,
      `Preserve exact topic numbering (e.g., "5.14", "4.8.1", "1.2") and syllabus references.`,
      `LIST EACH TOPIC ON ITS OWN: Emit every distinct syllabus topic as its own separate record. NEVER combine multiple topics into one record title with commas, "&", "/", or "and".`
    ].join("\n");
    const mapCleanRecords = (rawRecords, fallbackActiveGrade) => rawRecords.filter((r) => r && r.topic && r.topic.trim().length > 0).map((r) => {
      const normalized = normalizeGradeLabel(r.grade || "");
      const resolvedGrade = normalized ?? (extractAllGrades ? fallbackActiveGrade ?? "" : (gradeHint ? normalizeGradeLabel(gradeHint) ?? gradeHint.trim() : "") || fallbackActiveGrade || "");
      const gradeUncertain = !resolvedGrade;
      return {
        ...r,
        framework: frameworkHint ? frameworkHint : r.framework === "OBC" ? "OBC" : "CBC",
        grade: resolvedGrade,
        gradeUncertain,
        subject: r.subject?.trim() || subjectHint || "General Syllabus",
        topicCode: r.topicCode?.trim() || "",
        sourceReference: `${originalFilename}${r.topicCode ? ` \u2014 Code ${r.topicCode}` : ""}`
      };
    });
    try {
      if (ext === "pdf" && extractedText.length < 250) {
        if (buffer.length > 16 * 1024 * 1024) {
          return {
            records: [],
            extractionMethod: "deterministic",
            extractionStatus: "needs_review",
            extractionNotes: "This scanned PDF has no selectable text and exceeds 16 MB for inline OCR extraction. Upload a smaller or text-searchable PDF."
          };
        }
        const interaction = await withTimeout(
          withRetry2(
            () => ai.interactions.create({
              model: modelName,
              store: false,
              generation_config: { thinking_level: "low" },
              input: [
                {
                  type: "document",
                  data: buffer.toString("base64"),
                  mime_type: "application/pdf"
                },
                {
                  type: "text",
                  text: baseHeader
                }
              ],
              response_format: {
                type: "text",
                mime_type: "application/json",
                schema: EXTRACTION_JSON_SCHEMA
              }
            }),
            2
          ),
          AI_SCAN_TIMEOUT_MS,
          "Scanned PDF extraction"
        );
        const rawText = (interaction.output_text ?? "").trim();
        if (rawText) {
          const cleanedJson = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
          const parsed = JSON.parse(cleanedJson);
          const filenameGrade = normalizeGradeLabel(originalFilename);
          const merged = mergeDraftRecords(
            mapCleanRecords(parsed.records ?? [], extractAllGrades ? filenameGrade : null)
          );
          if (merged.length > 0) {
            const { detectedGrades, gradeUncertainCount } = summarizeGrades(merged);
            const uncertainNote = gradeUncertainCount > 0 ? ` (${gradeUncertainCount} held for grade review)` : "";
            return {
              records: merged,
              extractionMethod: "gemini",
              extractionStatus: "processed",
              detectedGrades,
              gradeUncertainCount,
              extractionNotes: `Extracted ${merged.length} structured topic record(s) from scanned PDF ${originalFilename}${detectedGrades.length ? ` across ${detectedGrades.join(", ")}` : ""}${uncertainNote}.`
            };
          }
        }
      } else if (extractedText.length > 0) {
        const chunks = splitTextIntoChunks(extractedText);
        const collected = [];
        let succeededChunks = 0;
        let stopAi = false;
        let budgetHit = false;
        const aiStartTime = Date.now();
        let activeGrade = extractAllGrades ? normalizeGradeLabel(originalFilename) : gradeHint ? normalizeGradeLabel(gradeHint) : normalizeGradeLabel(originalFilename);
        const processChunk = async (idx, carryGrade) => {
          const carryNote = carryGrade && idx > 0 ? `
Carry-over active grade from previous section: "${carryGrade}" (use this until a new Grade/Form heading appears in this section, then switch immediately).` : "";
          const chunkHeader = chunks.length > 1 ? `${baseHeader}

[Processing section ${idx + 1} of ${chunks.length} \u2014 extract every topic appearing in this section.]${carryNote}` : baseHeader;
          const interaction = await withTimeout(
            withRetry2(
              () => ai.interactions.create({
                model: modelName,
                store: false,
                generation_config: { thinking_level: "low" },
                input: `${chunkHeader}

Document text:
${chunks[idx]}`,
                response_format: {
                  type: "text",
                  mime_type: "application/json",
                  schema: EXTRACTION_JSON_SCHEMA
                }
              }),
              2
            ),
            AI_CHUNK_TIMEOUT_MS,
            `Section ${idx + 1} extraction`
          );
          const rawText = (interaction.output_text ?? "").trim();
          if (!rawText) return { records: [], idx };
          const cleanedJson = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
          const parsed = JSON.parse(cleanedJson);
          const cleaned = mapCleanRecords(parsed.records ?? [], carryGrade);
          return { records: cleaned, idx };
        };
        for (let batchStart = 0; batchStart < chunks.length && !stopAi; ) {
          if (batchStart > 0 && Date.now() - aiStartTime >= AI_TOTAL_BUDGET_MS) {
            budgetHit = true;
            break;
          }
          const batchSize = batchStart === 0 ? 1 : AI_CHUNK_CONCURRENCY;
          const batchIndices = [];
          for (let j = batchStart; j < Math.min(chunks.length, batchStart + batchSize); j++) {
            batchIndices.push(j);
          }
          const batchCarryGrade = activeGrade;
          const results = await Promise.allSettled(
            batchIndices.map((idx) => processChunk(idx, batchCarryGrade))
          );
          for (let k = 0; k < results.length; k++) {
            const res = results[k];
            const idx = batchIndices[k];
            if (res.status === "fulfilled") {
              const cleaned = res.value.records;
              if (cleaned.length > 0 || chunks.length === 1) {
                collected.push(...cleaned);
                succeededChunks++;
              }
              const lastHeading = detectLastGradeHeading(chunks[idx]);
              const lastRecWithGrade = [...cleaned].reverse().find((r) => r.grade && !r.gradeUncertain);
              if (lastHeading) {
                activeGrade = lastHeading;
              } else if (lastRecWithGrade) {
                activeGrade = lastRecWithGrade.grade;
              }
            } else {
              const classified = classifyAiError(res.reason);
              console.error(
                `Gemini extraction failed for chunk ${idx + 1}/${chunks.length}: ${classified.reason}`
              );
              if (!aiErrorNote) aiErrorNote = classified.reason;
              if (classified.fatal) {
                stopAi = true;
              }
            }
          }
          batchStart += batchIndices.length;
        }
        const merged = mergeDraftRecords(collected);
        if (merged.length > 0) {
          const { detectedGrades, gradeUncertainCount } = summarizeGrades(merged);
          const truncatedNote = extractedText.length > MAX_AI_CHUNKS * CHUNK_SIZE_CHARS ? " (very large document reached section limit)" : "";
          const budgetNote = budgetHit ? ` (stopped early at ${Math.round(AI_TOTAL_BUDGET_MS / 1e3)}s time limit \u2014 split PDF to extract remaining sections)` : "";
          const partialNote = succeededChunks < chunks.length && !budgetHit ? ` (${succeededChunks}/${chunks.length} sections succeeded)` : "";
          const gradesNote = detectedGrades.length > 0 ? ` across ${detectedGrades.join(", ")}` : "";
          const uncertainNote = gradeUncertainCount > 0 ? ` (${gradeUncertainCount} held for grade review)` : "";
          return {
            records: merged,
            extractionMethod: "gemini",
            extractionStatus: "processed",
            detectedGrades,
            gradeUncertainCount,
            extractionNotes: `Extracted ${merged.length} structured topic record(s) across ${succeededChunks} section(s) of ${originalFilename}${gradesNote}${uncertainNote}${partialNote}${budgetNote}${truncatedNote}.`
          };
        }
      }
    } catch (err) {
      const classified = classifyAiError(err);
      aiErrorNote = classified.reason;
      console.error("Gemini extraction fallback triggered:", classified.reason);
    }
  }
  const deterministicRecords = parsePlainTextDeterministic(
    extractedText,
    originalFilename,
    hints
  );
  if (deterministicRecords.length > 0) {
    const { detectedGrades, gradeUncertainCount } = summarizeGrades(deterministicRecords);
    const details = summarizeExtractionDetails(deterministicRecords);
    const gradesNote = detectedGrades.length > 0 ? ` across ${detectedGrades.join(", ")}` : "";
    const uncertainNote = gradeUncertainCount > 0 ? ` (${gradeUncertainCount} held for grade review)` : "";
    const fallbackReason = ai ? ` (AI fallback${aiErrorNote ? `: ${aiErrorNote}` : ""})` : " (local parser \u2014 no API needed)";
    return {
      records: deterministicRecords,
      extractionMethod: "deterministic",
      extractionStatus: "processed",
      detectedGrades,
      gradeUncertainCount,
      extractionNotes: `Extracted ${deterministicRecords.length} topic record(s) (${details})${gradesNote}${uncertainNote}${fallbackReason}. Review before publishing.`
    };
  }
  return {
    records: [],
    extractionMethod: "deterministic",
    extractionStatus: extractedText.length < 100 ? "failed" : "needs_review",
    extractionNotes: extractedText.length < 100 ? `No selectable text was found in this file (it is likely a scanned image PDF). ${aiErrorNote ? `AI scanning failed: ${aiErrorNote}.` : "Add a valid GEMINI_API_KEY for scanned PDF reading, upload a text-based PDF/DOCX, or enter topics under Paste Topics."}` : `Text was read from the file, but no standard numbered syllabus headings (e.g., 5.14 Topic Name or TOPIC 1: Name) were detected automatically.${aiErrorNote ? ` AI extraction failed: ${aiErrorNote}.` : ""} Copy and format the headings under Paste Topics or add entries via Add Manual Entry.`
  };
}

// server/planningDb.ts
import crypto5 from "crypto";
import fs4 from "fs";
import path5 from "path";
var DATA_DIR3 = path5.resolve(APP_ROOT, "data");
var PLANNING_DB_PATH = path5.join(DATA_DIR3, "planning-db.json");
function ensureDir() {
  try {
    fs4.mkdirSync(DATA_DIR3, { recursive: true });
  } catch (err) {
    console.warn("Warning: could not create planning data directory:", err);
  }
}
function atomicWriteJson2(targetPath, data) {
  try {
    ensureDir();
    const tmpPath = `${targetPath}.${crypto5.randomBytes(6).toString("hex")}.tmp`;
    fs4.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
    fs4.renameSync(tmpPath, targetPath);
  } catch (err) {
    console.error(`Warning: could not write ${path5.basename(targetPath)}:`, err);
  }
}
function deriveTitle(doc) {
  if (doc.kind === "individual_work_plan") {
    return `Individual Work Plan \u2014 ${doc.jobHolderName} (${doc.grade})`;
  }
  if (doc.kind === "lesson_plan") {
    return `${doc.subTopic || doc.topic} (${doc.grade})`;
  }
  if (doc.kind === "scheme") {
    return `${doc.subject} \u2014 ${doc.term} Scheme of Work (${doc.grade})`;
  }
  if (doc.kind === "weekly_forecast") {
    return `${doc.subject} Week ${doc.weekNumber} Forecast (${doc.grade})`;
  }
  if (doc.kind === "assessment") {
    return `${doc.examTitle} (${doc.grade})`;
  }
  return `${doc.title} (${doc.grade})`;
}
var PlanningDatabase = class {
  constructor() {
    this.recordIndex = /* @__PURE__ */ new Map();
    this.bySchemeIndex = /* @__PURE__ */ new Map();
    this.byForecastIndex = /* @__PURE__ */ new Map();
    ensureDir();
    this.data = this.load();
    this.rebuildIndexes();
  }
  load() {
    if (!fs4.existsSync(PLANNING_DB_PATH)) {
      const seeded = {
        version: 1,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        profile: DEFAULT_TEACHER_PROFILE,
        records: INITIAL_SAVED_DOCUMENTS.map((doc) => ({
          ...doc,
          version: doc.version ?? 1
        })),
        workLogs: [],
        notifications: []
      };
      atomicWriteJson2(PLANNING_DB_PATH, seeded);
      return seeded;
    }
    try {
      const raw = JSON.parse(fs4.readFileSync(PLANNING_DB_PATH, "utf-8"));
      if (raw && Array.isArray(raw.records)) {
        return {
          version: raw.version || 1,
          updatedAt: raw.updatedAt || (/* @__PURE__ */ new Date()).toISOString(),
          profile: { ...DEFAULT_TEACHER_PROFILE, ...raw.profile ?? {} },
          records: raw.records,
          workLogs: Array.isArray(raw.workLogs) ? raw.workLogs : [],
          notifications: Array.isArray(raw.notifications) ? raw.notifications : []
        };
      }
    } catch (err) {
      console.error("Failed to load planning DB, reinitializing:", err);
    }
    const fallback = {
      version: 1,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      profile: DEFAULT_TEACHER_PROFILE,
      records: INITIAL_SAVED_DOCUMENTS.map((doc) => ({ ...doc, version: 1 })),
      workLogs: [],
      notifications: []
    };
    atomicWriteJson2(PLANNING_DB_PATH, fallback);
    return fallback;
  }
  rebuildIndexes() {
    this.recordIndex.clear();
    this.bySchemeIndex.clear();
    this.byForecastIndex.clear();
    for (const rec of this.data.records) {
      this.recordIndex.set(rec.id, rec);
      if (rec.schemeId) {
        if (!this.bySchemeIndex.has(rec.schemeId)) {
          this.bySchemeIndex.set(rec.schemeId, /* @__PURE__ */ new Set());
        }
        this.bySchemeIndex.get(rec.schemeId).add(rec.id);
      }
      if (rec.forecastId) {
        if (!this.byForecastIndex.has(rec.forecastId)) {
          this.byForecastIndex.set(rec.forecastId, /* @__PURE__ */ new Set());
        }
        this.byForecastIndex.get(rec.forecastId).add(rec.id);
      }
    }
  }
  save() {
    this.data.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    this.data.version = (this.data.version || 1) + 1;
    atomicWriteJson2(PLANNING_DB_PATH, this.data);
  }
  // ==================== PROFILE ====================
  getProfile() {
    return this.data.profile;
  }
  saveProfile(patch) {
    this.data.profile = {
      ...this.data.profile,
      ...patch
    };
    this.save();
    return this.data.profile;
  }
  // ==================== TEACHING RECORDS (CENTRAL) ====================
  listRecords(filter) {
    const q = (filter?.q ?? "").trim().toLowerCase();
    return this.data.records.filter((r) => {
      if (filter?.type && r.type !== filter.type) return false;
      if (filter?.schemeId && r.schemeId !== filter.schemeId) return false;
      if (filter?.forecastId && r.forecastId !== filter.forecastId) return false;
      if (filter?.grade && r.grade !== filter.grade) return false;
      if (filter?.subject && r.subject.toLowerCase() !== filter.subject.toLowerCase()) {
        return false;
      }
      if (filter?.framework && r.framework !== filter.framework) return false;
      if (q) {
        const hit = r.title.toLowerCase().includes(q) || r.subject.toLowerCase().includes(q) || r.grade.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  getRecord(id) {
    return this.recordIndex.get(id) ?? null;
  }
  createRecord(input) {
    const validSchemeId = input.schemeId && this.recordIndex.has(input.schemeId) ? input.schemeId : void 0;
    const validForecastId = input.forecastId && this.recordIndex.has(input.forecastId) ? input.forecastId : void 0;
    const validLessonPlanId = input.lessonPlanId && this.recordIndex.has(input.lessonPlanId) ? input.lessonPlanId : void 0;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const id = input.id && input.id.trim() ? input.id.trim() : `doc-${input.type}-${crypto5.randomBytes(5).toString("hex")}`;
    const existing = this.recordIndex.get(id);
    if (existing) {
      return this.updateRecord(id, {
        title: input.title,
        subject: input.subject,
        grade: input.grade,
        framework: input.framework,
        content: input.content,
        schemeId: validSchemeId ?? existing.schemeId,
        weekNumber: input.weekNumber ?? existing.weekNumber,
        forecastId: validForecastId ?? existing.forecastId,
        dayOfWeek: input.dayOfWeek ?? existing.dayOfWeek,
        lessonPlanId: validLessonPlanId ?? existing.lessonPlanId,
        sourceTopicIds: input.sourceTopicIds ?? existing.sourceTopicIds,
        sourceOutcomeIds: input.sourceOutcomeIds ?? existing.sourceOutcomeIds
      }).record;
    }
    const record = {
      id,
      type: input.type,
      title: input.title?.trim() || deriveTitle(input.content),
      subject: input.subject,
      grade: input.grade,
      framework: input.framework,
      createdAt: now,
      updatedAt: now,
      version: 1,
      schemeId: validSchemeId,
      weekNumber: input.weekNumber,
      forecastId: validForecastId,
      dayOfWeek: input.dayOfWeek,
      lessonPlanId: validLessonPlanId,
      sourceTopicIds: input.sourceTopicIds,
      sourceOutcomeIds: input.sourceOutcomeIds,
      needsSync: false,
      content: input.content
    };
    this.data.records.unshift(record);
    this.rebuildIndexes();
    this.save();
    return record;
  }
  updateRecord(id, patch) {
    const idx = this.data.records.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    const current = this.data.records[idx];
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const nextVersion = (current.version ?? 1) + 1;
    const nextContent = patch.content ?? current.content;
    const updated = {
      ...current,
      ...patch,
      id: current.id,
      title: patch.title?.trim() || deriveTitle(nextContent),
      content: nextContent,
      version: nextVersion,
      updatedAt: now
    };
    this.data.records[idx] = updated;
    const affectedIds = [];
    let notification;
    if (current.type === "scheme") {
      const linkedIds = Array.from(this.bySchemeIndex.get(id) ?? []);
      const cascadeSet = new Set(linkedIds);
      for (const fId of linkedIds) {
        const sub = this.byForecastIndex.get(fId);
        if (sub) {
          for (const lpId of sub) cascadeSet.add(lpId);
        }
      }
      for (const affId of cascadeSet) {
        const affIdx = this.data.records.findIndex((r) => r.id === affId);
        if (affIdx < 0) continue;
        this.data.records[affIdx] = {
          ...this.data.records[affIdx],
          needsSync: true,
          syncNotice: `Parent Scheme of Work ("${updated.title}") was updated to v${nextVersion}. Review to align dates, topics, or outcomes.`
        };
        affectedIds.push(affId);
      }
      if (affectedIds.length > 0) {
        notification = {
          id: `ntf-${crypto5.randomBytes(5).toString("hex")}`,
          severity: "warning",
          title: "Scheme of Work Updated \u2014 Linked Plans Affected",
          message: `"${updated.title}" (v${nextVersion}) was modified. ${affectedIds.length} linked weekly forecast(s) / lesson plan(s) may need review.`,
          sourceDocumentId: id,
          affectedDocumentIds: affectedIds,
          dismissed: false,
          createdAt: now
        };
        this.data.notifications.unshift(notification);
        if (this.data.notifications.length > 100) {
          this.data.notifications = this.data.notifications.slice(0, 100);
        }
      }
    } else if (current.type === "weekly_forecast") {
      const linkedPlans = Array.from(this.byForecastIndex.get(id) ?? []);
      for (const lpId of linkedPlans) {
        const lpIdx = this.data.records.findIndex((r) => r.id === lpId);
        if (lpIdx < 0) continue;
        this.data.records[lpIdx] = {
          ...this.data.records[lpIdx],
          needsSync: true,
          syncNotice: `Parent Weekly Forecast ("${updated.title}") was updated to v${nextVersion}. Review this lesson plan for alignment.`
        };
        affectedIds.push(lpId);
      }
      if (affectedIds.length > 0) {
        notification = {
          id: `ntf-${crypto5.randomBytes(5).toString("hex")}`,
          severity: "info",
          title: "Weekly Forecast Updated \u2014 Lesson Plans Affected",
          message: `"${updated.title}" (v${nextVersion}) was updated. ${affectedIds.length} linked lesson plan(s) have been flagged for review.`,
          sourceDocumentId: id,
          affectedDocumentIds: affectedIds,
          dismissed: false,
          createdAt: now
        };
        this.data.notifications.unshift(notification);
      }
    }
    this.rebuildIndexes();
    this.save();
    return { record: updated, affectedIds, notification };
  }
  acknowledgeSync(id) {
    const idx = this.data.records.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    this.data.records[idx] = {
      ...this.data.records[idx],
      needsSync: false,
      syncNotice: void 0
    };
    this.rebuildIndexes();
    this.save();
    return this.data.records[idx];
  }
  deleteRecord(id) {
    const prev = this.data.records.length;
    this.data.records = this.data.records.filter((r) => r.id !== id);
    if (this.data.records.length !== prev) {
      this.rebuildIndexes();
      this.save();
      return true;
    }
    return false;
  }
  // ==================== NOTIFICATIONS ====================
  listNotifications(includeDismissed = false) {
    return this.data.notifications.filter((n) => includeDismissed || !n.dismissed);
  }
  dismissNotification(id) {
    const idx = this.data.notifications.findIndex((n) => n.id === id);
    if (idx < 0) return false;
    this.data.notifications[idx] = { ...this.data.notifications[idx], dismissed: true };
    this.save();
    return true;
  }
  // ==================== RECORDS OF WORK ====================
  listWorkLogs(filter) {
    return this.data.workLogs.filter((entry) => {
      if (filter?.schemeId && entry.schemeId !== filter.schemeId) return false;
      if (filter?.grade && entry.grade !== filter.grade) return false;
      if (filter?.subject && entry.subject.toLowerCase() !== filter.subject.toLowerCase()) {
        return false;
      }
      if (filter?.status && entry.status !== filter.status) return false;
      return true;
    }).sort((a, b) => {
      if (a.weekNumber !== b.weekNumber) return a.weekNumber - b.weekNumber;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }
  syncWorkLogsFromScheme(schemeId) {
    const schemeRec = this.recordIndex.get(schemeId);
    if (!schemeRec || schemeRec.content.kind !== "scheme") {
      throw new Error("Selected Scheme of Work was not found.");
    }
    const scheme = schemeRec.content;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let createdCount = 0;
    const linkedForecasts = this.listRecords({
      type: "weekly_forecast",
      schemeId
    });
    const forecastByWeek = /* @__PURE__ */ new Map();
    for (const f of linkedForecasts) {
      const fContent = f.content;
      if (fContent.weekNumber) forecastByWeek.set(fContent.weekNumber, f);
    }
    for (const row of scheme.rows) {
      if (row.isMilestoneRow) continue;
      const existing = this.data.workLogs.find(
        (w) => w.schemeId === schemeId && w.weekNumber === row.week
      );
      if (existing) continue;
      const matchedForecast = forecastByWeek.get(row.week);
      const entry = {
        id: `rowlog-${crypto5.randomBytes(5).toString("hex")}`,
        schemeId,
        forecastId: matchedForecast?.id,
        framework: scheme.framework,
        grade: scheme.grade,
        subject: scheme.subject,
        term: scheme.term,
        academicYear: scheme.year,
        weekNumber: row.week,
        plannedDate: row.date || `Week ${row.week}`,
        topic: row.topic,
        subTopic: row.subTopic,
        specificOutcome: row.specificOutcome || row.specificCompetences || "",
        status: "planned",
        dateTaught: "",
        challengesEncountered: "",
        remedialActivities: "",
        teacherRemarks: row.remarks || "",
        createdAt: now,
        updatedAt: now
      };
      this.data.workLogs.push(entry);
      createdCount++;
    }
    if (createdCount > 0) this.save();
    return {
      entries: this.listWorkLogs({ schemeId }),
      createdCount
    };
  }
  createWorkLogEntry(input) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const entry = {
      ...input,
      id: `rowlog-${crypto5.randomBytes(5).toString("hex")}`,
      createdAt: now,
      updatedAt: now
    };
    this.data.workLogs.push(entry);
    this.save();
    return entry;
  }
  updateWorkLogEntry(id, patch) {
    const idx = this.data.workLogs.findIndex((w) => w.id === id);
    if (idx < 0) return null;
    const current = this.data.workLogs[idx];
    const updated = {
      ...current,
      ...patch,
      id: current.id,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    this.data.workLogs[idx] = updated;
    this.save();
    return updated;
  }
  deleteWorkLogEntry(id) {
    const prev = this.data.workLogs.length;
    this.data.workLogs = this.data.workLogs.filter((w) => w.id !== id);
    if (this.data.workLogs.length !== prev) {
      this.save();
      return true;
    }
    return false;
  }
  getProgressionSummary() {
    let schemes = 0;
    let forecasts = 0;
    let lessonPlans = 0;
    let lessonNotes = 0;
    let assessments = 0;
    for (const r of this.data.records) {
      if (r.type === "scheme") schemes++;
      else if (r.type === "weekly_forecast") forecasts++;
      else if (r.type === "lesson_plan") lessonPlans++;
      else if (r.type === "lesson_notes") lessonNotes++;
      else if (r.type === "assessment" || r.type === "sba") assessments++;
    }
    return {
      schemes,
      forecasts,
      lessonPlans,
      lessonNotes,
      assessments,
      workLogEntries: this.data.workLogs.length,
      completedWorkLogs: this.data.workLogs.filter((w) => w.status === "completed").length,
      pendingNotifications: this.data.notifications.filter((n) => !n.dismissed).length
    };
  }
};
var planningDb = new PlanningDatabase();

// src/utils/diagramBuilder.ts
var ALLOWED_TAGS = /* @__PURE__ */ new Set([
  "svg",
  "g",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "path",
  "text",
  "tspan",
  "defs",
  "marker",
  "title",
  "desc"
]);
var ALLOWED_ATTRS = /* @__PURE__ */ new Set([
  "xmlns",
  "viewbox",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "d",
  "points",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "transform",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-anchor",
  "dominant-baseline",
  "id",
  "markerwidth",
  "markerheight",
  "refx",
  "refy",
  "orient",
  "markerunits",
  "marker-end",
  "marker-start",
  "letter-spacing"
]);
function escapeXml(text) {
  return String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function truncateLabel(text, maxLen = 28) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}\u2026` : clean;
}
function sanitizeDiagramSvg(rawSvg) {
  if (typeof rawSvg !== "string") return "";
  let svg = rawSvg.trim();
  if (!svg) return "";
  svg = svg.replace(/^```(?:svg|xml|html)?\s*/i, "").replace(/\s*```$/i, "").trim();
  if (!/<svg\b/i.test(svg) || !/<\/svg>/i.test(svg)) return "";
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, "");
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "");
  svg = svg.replace(/<style[\s\S]*?<\/style>/gi, "");
  svg = svg.replace(/<!--[\s\S]*?-->/g, "");
  svg = svg.replace(/<\/?([a-zA-Z][\w:-]*)(\s[^>]*)?\/?>/g, (full, tagName, attrs = "") => {
    const tag = tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return "";
    if (full.startsWith("</")) return `</${tag}>`;
    const isSelfClosing = full.trim().endsWith("/>");
    const safeAttrs = [];
    const attrRe = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let m;
    while ((m = attrRe.exec(attrs)) !== null) {
      const name = m[1].toLowerCase();
      const val = (m[2] ?? m[3] ?? m[4] ?? "").trim();
      if (name.startsWith("on")) continue;
      if (!ALLOWED_ATTRS.has(name)) continue;
      if (/javascript:|vbscript:|data:|expression\s*\(|https?:|\/\//i.test(val)) {
        if (name !== "xmlns") continue;
        if (!/^http:\/\/www\.w3\.org\/2000\/svg$/i.test(val)) continue;
      }
      if ((name === "marker-end" || name === "marker-start") && !/^url\(#[\w-]+\)$/i.test(val)) {
        continue;
      }
      safeAttrs.push(`${name === "viewbox" ? "viewBox" : name === "markerwidth" ? "markerWidth" : name === "markerheight" ? "markerHeight" : name === "refx" ? "refX" : name === "refy" ? "refY" : name === "markerunits" ? "markerUnits" : name}="${escapeXml(val)}"`);
    }
    if (tag === "svg" && !safeAttrs.some((a) => a.startsWith("xmlns="))) {
      safeAttrs.unshift('xmlns="http://www.w3.org/2000/svg"');
    }
    const attrStr = safeAttrs.length ? ` ${safeAttrs.join(" ")}` : "";
    return isSelfClosing ? `<${tag}${attrStr} />` : `<${tag}${attrStr}>`;
  });
  const start = svg.search(/<svg\b/i);
  const end = svg.toLowerCase().lastIndexOf("</svg>");
  if (start === -1 || end === -1 || end <= start) return "";
  return svg.slice(start, end + 6);
}
function wrapSvg(body, width = 460, height = 220) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Times New Roman, Georgia, serif"><rect x="1" y="1" width="${width - 2}" height="${height - 2}" fill="#ffffff" stroke="#cbd5e1" stroke-width="1" rx="4" /><defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#0f172a" /></marker></defs>${body}</svg>`;
}
function buildFractionNumberLineSvg(titleLabel) {
  const parts = 8;
  const x0 = 50;
  const barW = 360;
  const seg = barW / parts;
  let bars = "";
  for (let i = 0; i < parts; i++) {
    const fill = i < 3 ? "#cbd5e1" : "#ffffff";
    bars += `<rect x="${x0 + i * seg}" y="58" width="${seg}" height="44" fill="${fill}" stroke="#0f172a" stroke-width="1.5" />`;
  }
  let ticks = "";
  const labels = ["0", "1/4", "1/2", "3/4", "1"];
  for (let i = 0; i <= 4; i++) {
    const tx = x0 + i * (barW / 4);
    ticks += `<line x1="${tx}" y1="146" x2="${tx}" y2="162" stroke="#0f172a" stroke-width="1.5" />`;
    ticks += `<text x="${tx}" y="179" font-size="12" text-anchor="middle" fill="#0f172a">${labels[i]}</text>`;
  }
  return wrapSvg(
    `<text x="230" y="28" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">${escapeXml(truncateLabel(titleLabel, 42))}</text><text x="230" y="48" font-size="11" text-anchor="middle" fill="#334155">Fraction Bar Model (3 of 8 shaded = 3/8)</text>` + bars + `<line x1="${x0}" y1="154" x2="${x0 + barW}" y2="154" stroke="#0f172a" stroke-width="1.8" marker-end="url(#arrow)" />` + ticks + `<text x="230" y="202" font-size="10.5" font-style="italic" text-anchor="middle" fill="#475569">Mark or shade equivalent values on the number line above</text>`
  );
}
function buildGeometryTriangleRectSvg() {
  return wrapSvg(
    `<text x="230" y="26" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">Plane Shapes &amp; Right-Angled Triangle</text><polygon points="48,164 188,164 48,64" fill="#f8fafc" stroke="#0f172a" stroke-width="1.8" /><rect x="48" y="150" width="14" height="14" fill="none" stroke="#0f172a" stroke-width="1.3" /><text x="118" y="182" font-size="11.5" text-anchor="middle" fill="#0f172a">Base (b = 8 cm)</text><text x="34" y="118" font-size="11.5" text-anchor="middle" fill="#0f172a" transform="rotate(-90 34 118)">Height (h = 6 cm)</text><text x="132" y="106" font-size="11.5" text-anchor="start" fill="#0f172a">Hypotenuse (c)</text><rect x="255" y="76" width="165" height="88" fill="#f8fafc" stroke="#0f172a" stroke-width="1.8" /><rect x="255" y="152" width="12" height="12" fill="none" stroke="#0f172a" stroke-width="1.2" /><rect x="408" y="152" width="12" height="12" fill="none" stroke="#0f172a" stroke-width="1.2" /><text x="337" y="68" font-size="11.5" text-anchor="middle" fill="#0f172a">Length (l = 12 cm)</text><text x="434" y="122" font-size="11.5" text-anchor="middle" fill="#0f172a" transform="rotate(90 434 122)">Width (w = 5 cm)</text><text x="337" y="124" font-size="10.5" font-style="italic" text-anchor="middle" fill="#334155">Area = l \xD7 w</text><text x="230" y="204" font-size="10.5" font-style="italic" text-anchor="middle" fill="#475569">Not drawn to scale \u2014 use the labelled dimensions in your calculations</text>`
  );
}
function buildCircleSvg() {
  return wrapSvg(
    `<text x="230" y="26" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">Parts of a Circle</text><circle cx="220" cy="116" r="70" fill="#f8fafc" stroke="#0f172a" stroke-width="2" /><circle cx="220" cy="116" r="3" fill="#0f172a" /><line x1="150" y1="116" x2="290" y2="116" stroke="#0f172a" stroke-width="1.5" stroke-dasharray="4 3" /><line x1="220" y1="116" x2="269" y2="66" stroke="#0f172a" stroke-width="1.8" /><line x1="168" y1="162" x2="272" y2="162" stroke="#334155" stroke-width="1.5" /><text x="220" y="132" font-size="11" text-anchor="middle" fill="#0f172a">Centre (O)</text><text x="260" y="88" font-size="11" text-anchor="start" fill="#0f172a">Radius (r)</text><text x="190" y="109" font-size="11" text-anchor="middle" fill="#0f172a">Diameter (d)</text><text x="220" y="177" font-size="11" text-anchor="middle" fill="#334155">Chord</text><text x="315" y="114" font-size="11" text-anchor="start" fill="#0f172a">\u2190 Circumference</text><line x1="291" y1="112" x2="312" y2="112" stroke="#0f172a" stroke-width="1" /><text x="230" y="205" font-size="10.5" font-style="italic" text-anchor="middle" fill="#475569">d = 2r \xB7 Circumference = 2\u03C0r \xB7 Area = \u03C0r\xB2</text>`
  );
}
function buildVennDiagramSvg() {
  return wrapSvg(
    `<text x="230" y="24" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">Two-Set Venn Diagram (Universal Set U)</text><rect x="64" y="38" width="332" height="148" fill="#ffffff" stroke="#0f172a" stroke-width="1.8" /><text x="76" y="56" font-size="13" font-weight="bold" fill="#0f172a">U</text><circle cx="192" cy="114" r="56" fill="#e2e8f0" fill-opacity="0.45" stroke="#0f172a" stroke-width="1.8" /><circle cx="268" cy="114" r="56" fill="#cbd5e1" fill-opacity="0.45" stroke="#0f172a" stroke-width="1.8" /><text x="150" y="76" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">A</text><text x="310" y="76" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">B</text><text x="230" y="118" font-size="12" font-weight="bold" text-anchor="middle" fill="#0f172a">A \u2229 B</text><text x="158" y="122" font-size="11" text-anchor="middle" fill="#334155">A only</text><text x="302" y="122" font-size="11" text-anchor="middle" fill="#334155">B only</text><text x="352" y="174" font-size="10.5" text-anchor="middle" fill="#475569">(A \u222A B)'</text><text x="230" y="206" font-size="10.5" font-style="italic" text-anchor="middle" fill="#475569">Insert elements into each region as directed</text>`
  );
}
function buildArrowMappingSvg() {
  return wrapSvg(
    `<text x="230" y="26" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">Arrow Diagram \u2014 Relation / Mapping</text><ellipse cx="128" cy="116" rx="54" ry="66" fill="#f8fafc" stroke="#0f172a" stroke-width="1.8" /><ellipse cx="332" cy="116" rx="54" ry="66" fill="#f8fafc" stroke="#0f172a" stroke-width="1.8" /><text x="128" y="42" font-size="11.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Domain (x)</text><text x="332" y="42" font-size="11.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Range (y)</text><text x="128" y="84" font-size="12" text-anchor="middle" fill="#0f172a">1</text><text x="128" y="119" font-size="12" text-anchor="middle" fill="#0f172a">2</text><text x="128" y="154" font-size="12" text-anchor="middle" fill="#0f172a">3</text><text x="332" y="84" font-size="12" text-anchor="middle" fill="#0f172a">2</text><text x="332" y="119" font-size="12" text-anchor="middle" fill="#0f172a">4</text><text x="332" y="154" font-size="12" text-anchor="middle" fill="#0f172a">6</text><line x1="146" y1="80" x2="310" y2="80" stroke="#0f172a" stroke-width="1.4" marker-end="url(#arrow)" /><line x1="146" y1="115" x2="310" y2="115" stroke="#0f172a" stroke-width="1.4" marker-end="url(#arrow)" /><line x1="146" y1="150" x2="310" y2="150" stroke="#0f172a" stroke-width="1.4" marker-end="url(#arrow)" /><text x="230" y="204" font-size="10.5" font-style="italic" text-anchor="middle" fill="#475569">Rule example: y = 2x \xB7 State the type of relation shown</text>`
  );
}
function buildBarChartSvg() {
  const bars = [
    { label: "Mon", h: 62 },
    { label: "Tue", h: 98 },
    { label: "Wed", h: 74 },
    { label: "Thu", h: 112 },
    { label: "Fri", h: 86 }
  ];
  let barMarkup = "";
  bars.forEach((b, i) => {
    const x = 96 + i * 62;
    const y = 166 - b.h;
    barMarkup += `<rect x="${x}" y="${y}" width="38" height="${b.h}" fill="#cbd5e1" stroke="#0f172a" stroke-width="1.4" />`;
    barMarkup += `<text x="${x + 19}" y="182" font-size="11" text-anchor="middle" fill="#0f172a">${b.label}</text>`;
  });
  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const gy = 166 - i * 30;
    grid += `<line x1="74" y1="${gy}" x2="412" y2="${gy}" stroke="#e2e8f0" stroke-width="1" />`;
    grid += `<text x="66" y="${gy + 4}" font-size="10.5" text-anchor="end" fill="#334155">${i * 10}</text>`;
  }
  return wrapSvg(
    `<text x="230" y="24" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">Sample Bar Chart Grid (Data Representation)</text>` + grid + `<line x1="74" y1="166" x2="418" y2="166" stroke="#0f172a" stroke-width="1.8" marker-end="url(#arrow)" /><line x1="74" y1="166" x2="74" y2="40" stroke="#0f172a" stroke-width="1.8" marker-end="url(#arrow)" />` + barMarkup + `<text x="28" y="108" font-size="11" text-anchor="middle" fill="#0f172a" transform="rotate(-90 28 108)">Frequency</text><text x="245" y="204" font-size="10.5" font-style="italic" text-anchor="middle" fill="#475569">Replace labels and bar heights with your class data set</text>`
  );
}
function buildWaterCycleSvg() {
  return wrapSvg(
    `<text x="230" y="24" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">The Water Cycle</text><rect x="165" y="42" width="130" height="36" rx="14" fill="#f8fafc" stroke="#0f172a" stroke-width="1.5" /><text x="230" y="64" font-size="11.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Condensation (Clouds)</text><rect x="316" y="98" width="118" height="38" rx="6" fill="#f8fafc" stroke="#0f172a" stroke-width="1.5" /><text x="375" y="121" font-size="11.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Precipitation</text><rect x="155" y="152" width="150" height="36" rx="6" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.5" /><text x="230" y="174" font-size="11.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Collection (Rivers/Lakes)</text><rect x="26" y="98" width="118" height="38" rx="6" fill="#f8fafc" stroke="#0f172a" stroke-width="1.5" /><text x="85" y="121" font-size="11.5" font-weight="bold" text-anchor="middle" fill="#0f172a">Evaporation</text><line x1="296" y1="62" x2="364" y2="96" stroke="#0f172a" stroke-width="1.6" marker-end="url(#arrow)" /><line x1="364" y1="138" x2="306" y2="168" stroke="#0f172a" stroke-width="1.6" marker-end="url(#arrow)" /><line x1="154" y1="168" x2="96" y2="138" stroke="#0f172a" stroke-width="1.6" marker-end="url(#arrow)" /><line x1="96" y1="96" x2="163" y2="62" stroke="#0f172a" stroke-width="1.6" marker-end="url(#arrow)" /><text x="230" y="121" font-size="10.5" text-anchor="middle" fill="#334155">Heat from Sun \u2191</text>`
  );
}
function buildFoodChainSvg() {
  const boxes = [
    { x: 24, label: "Sun", sub: "Energy Source" },
    { x: 132, label: "Producer", sub: "e.g. Grass / Maize" },
    { x: 240, label: "Consumer", sub: "e.g. Goat / Locust" },
    { x: 348, label: "Decomposer", sub: "Bacteria / Fungi" }
  ];
  let markup = `<text x="230" y="28" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">Simple Food Chain &amp; Energy Flow</text>`;
  boxes.forEach((b, i) => {
    markup += `<rect x="${b.x}" y="82" width="88" height="58" rx="6" fill="#f8fafc" stroke="#0f172a" stroke-width="1.5" />`;
    markup += `<text x="${b.x + 44}" y="106" font-size="11.5" font-weight="bold" text-anchor="middle" fill="#0f172a">${b.label}</text>`;
    markup += `<text x="${b.x + 44}" y="124" font-size="9.5" text-anchor="middle" fill="#334155">${b.sub}</text>`;
    if (i < boxes.length - 1) {
      markup += `<line x1="${b.x + 89}" y1="111" x2="${boxes[i + 1].x - 3}" y2="111" stroke="#0f172a" stroke-width="1.6" marker-end="url(#arrow)" />`;
    }
  });
  markup += `<text x="230" y="182" font-size="10.5" font-style="italic" text-anchor="middle" fill="#475569">Arrows show the direction of energy transfer from one organism to the next</text>`;
  return wrapSvg(markup);
}
function buildElectricCircuitSvg() {
  return wrapSvg(
    `<text x="230" y="26" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">Simple Series Electric Circuit</text><polyline points="110,64 110,164 350,164 350,64 110,64" fill="none" stroke="#0f172a" stroke-width="1.8" /><rect x="206" y="148" width="48" height="32" fill="#ffffff" stroke="none" /><line x1="222" y1="146" x2="222" y2="182" stroke="#0f172a" stroke-width="2.2" /><line x1="238" y1="154" x2="238" y2="174" stroke="#0f172a" stroke-width="3.5" /><text x="210" y="142" font-size="12" font-weight="bold" fill="#0f172a">+</text><text x="245" y="142" font-size="12" font-weight="bold" fill="#0f172a">\u2212</text><text x="230" y="198" font-size="11" text-anchor="middle" fill="#0f172a">Cell / Battery</text><circle cx="230" cy="64" r="18" fill="#ffffff" stroke="#0f172a" stroke-width="1.8" /><line x1="217" y1="51" x2="243" y2="77" stroke="#0f172a" stroke-width="1.5" /><line x1="243" y1="51" x2="217" y2="77" stroke="#0f172a" stroke-width="1.5" /><text x="230" y="42" font-size="11" text-anchor="middle" fill="#0f172a">Bulb (Load)</text><rect x="340" y="96" width="20" height="36" fill="#ffffff" stroke="none" /><circle cx="350" cy="96" r="3.5" fill="#ffffff" stroke="#0f172a" stroke-width="1.5" /><circle cx="350" cy="132" r="3.5" fill="#ffffff" stroke="#0f172a" stroke-width="1.5" /><line x1="350" y1="132" x2="372" y2="102" stroke="#0f172a" stroke-width="1.8" /><text x="380" y="118" font-size="11" text-anchor="start" fill="#0f172a">Switch</text><text x="100" y="118" font-size="11" text-anchor="end" fill="#0f172a">Connecting</text><text x="100" y="131" font-size="11" text-anchor="end" fill="#0f172a">Wire</text>`
  );
}
function buildCompassRoseSvg() {
  return wrapSvg(
    `<text x="230" y="26" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">Compass Rose (Cardinal &amp; Intercardinal Directions)</text><circle cx="230" cy="116" r="56" fill="#f8fafc" stroke="#0f172a" stroke-width="1.4" stroke-dasharray="3 3" /><line x1="230" y1="48" x2="230" y2="184" stroke="#0f172a" stroke-width="2" marker-start="url(#arrow)" /><line x1="162" y1="116" x2="298" y2="116" stroke="#0f172a" stroke-width="2" /><line x1="184" y1="70" x2="276" y2="162" stroke="#334155" stroke-width="1.2" /><line x1="276" y1="70" x2="184" y2="162" stroke="#334155" stroke-width="1.2" /><text x="230" y="42" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">N</text><text x="230" y="200" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">S</text><text x="309" y="120" font-size="13" font-weight="bold" text-anchor="start" fill="#0f172a">E</text><text x="151" y="120" font-size="13" font-weight="bold" text-anchor="end" fill="#0f172a">W</text><text x="285" y="65" font-size="10.5" fill="#334155">NE</text><text x="285" y="173" font-size="10.5" fill="#334155">SE</text><text x="175" y="173" font-size="10.5" text-anchor="end" fill="#334155">SW</text><text x="175" y="65" font-size="10.5" text-anchor="end" fill="#334155">NW</text>`
  );
}
function buildConceptFlowSvg(topic, subTopic, nodes) {
  const labels = [
    truncateLabel(topic || "Main Topic", 20),
    truncateLabel(subTopic || "Key Concept", 20),
    truncateLabel(nodes[0] || "Worked Example", 20),
    truncateLabel(nodes[1] || "Practice / Check", 20)
  ];
  const xs = [20, 130, 240, 350];
  let markup = `<text x="230" y="28" font-size="13" font-weight="bold" text-anchor="middle" fill="#0f172a">Lesson Concept Flow Diagram</text>`;
  labels.forEach((lbl, i) => {
    markup += `<rect x="${xs[i]}" y="76" width="90" height="68" rx="8" fill="${i === 0 ? "#e2e8f0" : "#ffffff"}" stroke="#0f172a" stroke-width="1.5" />`;
    markup += `<text x="${xs[i] + 45}" y="97" font-size="9.5" font-weight="bold" text-anchor="middle" fill="#475569">STEP ${i + 1}</text>`;
    markup += `<text x="${xs[i] + 45}" y="118" font-size="10.5" font-weight="bold" text-anchor="middle" fill="#0f172a">${escapeXml(lbl)}</text>`;
    if (i < labels.length - 1) {
      markup += `<line x1="${xs[i] + 91}" y1="110" x2="${xs[i + 1] - 3}" y2="110" stroke="#0f172a" stroke-width="1.6" marker-end="url(#arrow)" />`;
    }
  });
  markup += `<text x="230" y="182" font-size="10.5" font-style="italic" text-anchor="middle" fill="#475569">Chalkboard visual organizer \u2014 add specific facts or labels under each step</text>`;
  return wrapSvg(markup);
}
function buildDiagramsForTopic(params) {
  const haystack = `${params.subject} ${params.topic} ${params.subTopic} ${(params.outcomes ?? []).join(" ")}`.toLowerCase();
  const diagrams = [];
  if (/fraction|decimal|percent|ratio|number line|half|quarter/.test(haystack)) {
    diagrams.push({
      title: `Fraction Bar Model & Number Line \u2014 ${truncateLabel(params.subTopic || params.topic, 34)}`,
      caption: "Printable chalkboard visual for comparing parts of a whole and plotting fractions on a number line.",
      svg: buildFractionNumberLineSvg(params.subTopic || "Fractions & Number Line")
    });
  }
  if (/triangle|rectangle|square|perimeter|area|angle|polygon|geometry|pythagor|quadrilateral/.test(haystack)) {
    diagrams.push({
      title: "Labelled Plane Shapes & Right-Angled Triangle",
      caption: "Use the dimensions shown to calculate perimeter, area, or missing sides/angles.",
      svg: buildGeometryTriangleRectSvg()
    });
  }
  if (/circle|radius|diameter|circumference|chord|arc|sector/.test(haystack)) {
    diagrams.push({
      title: "Parts of a Circle",
      caption: "Key definitions: centre (O), radius (r), diameter (d), chord, and circumference.",
      svg: buildCircleSvg()
    });
  }
  if (/\bset\b|\bsets\b|venn|union|intersection|complement/.test(haystack)) {
    diagrams.push({
      title: "Two-Set Venn Diagram",
      caption: "Label elements belonging to A only, B only, the intersection (A \u2229 B), and outside.",
      svg: buildVennDiagramSvg()
    });
  }
  if (/relation|mapping|function|domain|range|arrow diagram|ordered pair/.test(haystack)) {
    diagrams.push({
      title: "Arrow Diagram (Domain to Range)",
      caption: "Illustrates one-to-one, one-to-many, or many-to-one relations between sets.",
      svg: buildArrowMappingSvg()
    });
  }
  if (/bar chart|graph|statistic|frequency|data|tally|histogram|chart/.test(haystack)) {
    diagrams.push({
      title: "Bar Chart Axes & Frequency Grid",
      caption: "Label axes, choose a uniform scale, and plot frequencies from class observations.",
      svg: buildBarChartSvg()
    });
  }
  if (/water cycle|evaporat|condensat|precipitat|rain|transpir/.test(haystack)) {
    diagrams.push({
      title: "The Water Cycle",
      caption: "Shows how heat from the Sun drives evaporation, condensation, precipitation, and collection.",
      svg: buildWaterCycleSvg()
    });
  }
  if (/food chain|ecosystem|photosynth|plant|producer|consumer|decomposer|ecology/.test(haystack)) {
    diagrams.push({
      title: "Food Chain & Energy Flow",
      caption: "Trace energy transfer from the Sun through producers, consumers, and decomposers.",
      svg: buildFoodChainSvg()
    });
  }
  if (/circuit|electric|current|voltage|battery|bulb|switch|resistor|conduct/.test(haystack)) {
    diagrams.push({
      title: "Simple Series Electric Circuit",
      caption: "Standard schematic symbols for a cell/battery, connecting wire, open switch, and bulb.",
      svg: buildElectricCircuitSvg()
    });
  }
  if (/compass|direction|cardinal|bearing|map|north|south|east|west|latitude|longitude/.test(haystack)) {
    diagrams.push({
      title: "Compass Rose \u2014 Directions",
      caption: "Cardinal (N, E, S, W) and intercardinal (NE, SE, SW, NW) directions.",
      svg: buildCompassRoseSvg()
    });
  }
  if (diagrams.length === 0) {
    const cleanOutcomes = (params.outcomes ?? []).map(
      (o) => o.replace(/^\d+(?:\.\d+)*\s*[-–:.]?\s*/, "").trim()
    );
    diagrams.push({
      title: `Visual Concept Flow \u2014 ${truncateLabel(params.subTopic || params.topic, 34)}`,
      caption: "Printable teaching sequence diagram for board explanation and learner notebooks.",
      svg: buildConceptFlowSvg(params.topic, params.subTopic, cleanOutcomes)
    });
  }
  return diagrams.slice(0, 2);
}

// src/utils/templateGenerator.ts
function formatWeekRange(termStartDate, weekIndex) {
  if (!termStartDate) return `Week ${weekIndex + 1}`;
  const start = /* @__PURE__ */ new Date(`${termStartDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return `Week ${weekIndex + 1}`;
  const monday = new Date(start);
  monday.setDate(start.getDate() + weekIndex * 7);
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  const fmt = (d) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  return `${fmt(monday)} \u2013 ${fmt(friday)}`;
}
function uniqueNonEmpty(values) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const raw of values) {
    const clean = String(raw || "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}
function flattenContext(input) {
  const units = [];
  const topics = input.curriculumContext?.topics ?? [];
  for (const t of topics) {
    const topicLabel = [t.code, t.topic].filter(Boolean).join(" ").replace(/^(\S+)\s+\1\b/, "$1").trim() || t.topic;
    const ref = t.sourceReference || `${input.framework} ${input.grade} ${input.subject} Syllabus`;
    const aids = uniqueNonEmpty(t.recommendedAids ?? []);
    const competences = uniqueNonEmpty(t.competences ?? []);
    const values = uniqueNonEmpty(t.values ?? []);
    const crossCuttingIssues = uniqueNonEmpty(t.crossCuttingIssues ?? []);
    if (t.subtopics && t.subtopics.length > 0) {
      for (const s of t.subtopics) {
        const subLabel = [s.code, s.title].filter(Boolean).join(" ").replace(/^(\S+)\s+\1\b/, "$1").trim() || s.title || topicLabel;
        const outcomes = uniqueNonEmpty(
          (s.outcomes ?? []).map(
            (o) => o.code && !o.description.startsWith(o.code) ? `${o.code} ${o.description}` : o.description
          )
        );
        const contentAreas = uniqueNonEmpty(
          (s.outcomes ?? []).flatMap((o) => o.contentAreas ?? [])
        );
        const skillsValues = uniqueNonEmpty(
          (s.outcomes ?? []).flatMap((o) => o.skillsValues ?? [])
        );
        const activities = uniqueNonEmpty(
          (s.outcomes ?? []).flatMap((o) => o.suggestedActivities ?? [])
        );
        const assessments = uniqueNonEmpty(
          (s.outcomes ?? []).flatMap((o) => o.assessmentGuidelines ?? [])
        );
        units.push({
          topicId: t.id,
          subtopicId: s.id,
          topicCode: t.code || "",
          topic: topicLabel,
          subTopic: subLabel,
          outcomes,
          contentAreas,
          skillsValues,
          crossCuttingIssues,
          activities,
          assessments,
          aids,
          competences,
          values,
          reference: ref
        });
      }
    } else {
      units.push({
        topicId: t.id,
        subtopicId: "",
        topicCode: t.code || "",
        topic: topicLabel,
        subTopic: input.subTopic || topicLabel,
        outcomes: input.specificOutcome ? [input.specificOutcome] : competences,
        contentAreas: [],
        skillsValues: [],
        crossCuttingIssues,
        activities: [],
        assessments: [],
        aids,
        competences,
        values,
        reference: ref
      });
    }
  }
  if (units.length === 0) {
    const fallbackTopic = input.topic.trim() || `${input.subject} Core Topic`;
    const fallbackSub = input.subTopic.trim() || fallbackTopic;
    units.push({
      topicId: "",
      subtopicId: "",
      topicCode: "",
      topic: fallbackTopic,
      subTopic: fallbackSub,
      outcomes: input.specificOutcome?.trim() ? [input.specificOutcome.trim()] : [],
      contentAreas: [],
      skillsValues: [],
      crossCuttingIssues: [],
      activities: [],
      assessments: [],
      aids: [],
      competences: [],
      values: [],
      reference: `${input.framework} ${input.grade} ${input.subject} Syllabus`
    });
  }
  return units;
}
function buildLessonStageDurations(totalMinutes) {
  const safeTotal = Math.max(20, Math.round(totalMinutes || 40));
  const intro = Math.max(3, Math.round(safeTotal * 0.12));
  const explore = Math.max(5, Math.round(safeTotal * 0.25));
  const practice = Math.max(5, Math.round(safeTotal * 0.3));
  const assess = Math.max(4, Math.round(safeTotal * 0.2));
  const conclusion = Math.max(3, safeTotal - intro - explore - practice - assess);
  const diff = safeTotal - (intro + explore + practice + assess + conclusion);
  return [intro, explore, practice + diff, assess, conclusion];
}
function defaultMaterials(aids) {
  const list = uniqueNonEmpty(aids);
  if (list.length > 0) return list.join(", ");
  return "Chalkboard, chalk, exercise books, manila chart, locally available classroom aids";
}
function buildSchemeTemplate(input) {
  const units = flattenContext(input);
  const weeksCount = Math.min(14, Math.max(4, Math.round(input.weeksCount || 13)));
  const planByWeek = /* @__PURE__ */ new Map();
  for (const w of input.weeklyTopicPlan ?? []) {
    if (w && Number.isFinite(w.week)) planByWeek.set(w.week, w);
  }
  const rows = [];
  const defaultMidWeek = weeksCount >= 10 ? Math.floor(weeksCount / 2) : -1;
  const isCbc = input.framework === "CBC";
  const noteSuffix = input.customNotes?.trim() ? ` | Note: ${input.customNotes.trim()}` : "";
  let teachingIndex = 0;
  for (let week = 1; week <= weeksCount; week++) {
    const dateRange = formatWeekRange(input.termStartDate, week - 1);
    const assigned = planByWeek.get(week);
    if (assigned?.isMilestone) {
      rows.push({
        week,
        date: dateRange,
        isMilestoneRow: true,
        milestoneLabel: assigned.topic || "Assessment & Review",
        topic: assigned.topic || "Assessment & Review",
        subTopic: "Revision & Progress Check",
        specificCompetences: isCbc ? "Demonstrate mastery of covered term competences." : "",
        specificOutcome: isCbc ? void 0 : "Demonstrate understanding of covered term outcomes.",
        content: "Term topics covered prior to this week",
        learningActivities: [
          "Structured revision exercises on key concepts",
          "Individual assessment task and marking",
          "Feedback and targeted remedial support"
        ],
        expectedStandard: "Learners complete the milestone task accurately according to class rubric.",
        tlMethods: "Guided revision, written/practical assessment, peer review",
        tlMaterials: "Test papers, chalkboard, marking scheme, exercise books",
        assessmentMethods: "Formal milestone test / class assessment",
        references: `${input.framework} ${input.grade} ${input.subject} Syllabus`,
        remarks: ""
      });
      continue;
    }
    if (!assigned && week === weeksCount) {
      rows.push({
        week,
        date: dateRange,
        isMilestoneRow: true,
        milestoneLabel: "Revision & End-of-Term Assessment",
        topic: "Revision & End-of-Term Assessment",
        subTopic: "Comprehensive Term Review",
        specificCompetences: isCbc ? "Apply term competences in summative tasks." : "",
        specificOutcome: isCbc ? void 0 : "Recall and apply term learning outcomes in summative tasks.",
        content: "All topics taught during the term",
        learningActivities: [
          "Review key concepts and address difficult areas",
          "Administer end-of-term examination",
          "Mark, record scores, and prepare learner feedback"
        ],
        expectedStandard: "Learners demonstrate expected standard across term topics.",
        tlMethods: "Revision Q&A, summative test, feedback conference",
        tlMaterials: "Examination papers, marking key, mark sheet, chalkboard",
        assessmentMethods: input.assessmentSchedule?.trim() || "End-of-term examination",
        references: `${input.framework} ${input.grade} ${input.subject} Syllabus`,
        remarks: ""
      });
      continue;
    }
    if (!assigned && week === defaultMidWeek) {
      rows.push({
        week,
        date: dateRange,
        isMilestoneRow: true,
        milestoneLabel: "Mid-Term Test & Remediation",
        topic: "Mid-Term Test & Remediation",
        subTopic: "Progress Assessment (Weeks 1\u2013" + (week - 1) + ")",
        specificCompetences: isCbc ? "Demonstrate competences covered in the first half of the term." : "",
        specificOutcome: isCbc ? void 0 : "Demonstrate mastery of learning outcomes taught so far.",
        content: "First-half term topics",
        learningActivities: [
          "Short recap of first-half topics",
          "Mid-term written/practical test",
          "Corrections and remedial coaching for struggling learners"
        ],
        expectedStandard: "Learners meet mid-term benchmark and correct identified gaps.",
        tlMethods: "Assessment, whole-class review, remedial grouping",
        tlMaterials: "Assessment sheets, chalkboard, marking guide",
        assessmentMethods: "Mid-term test",
        references: `${input.framework} ${input.grade} ${input.subject} Syllabus`,
        remarks: ""
      });
      continue;
    }
    let unit = units[teachingIndex % units.length];
    if (assigned?.topic) {
      const topicUnits = units.filter(
        (u) => assigned.topicId && u.topicId === assigned.topicId || u.topic.toLowerCase().includes(assigned.topic.toLowerCase()) || assigned.topic.toLowerCase().includes(u.topic.toLowerCase())
      );
      let chosenUnits = topicUnits;
      if (topicUnits.length > 0 && assigned.subtopicIds && assigned.subtopicIds.length > 0) {
        const idSet = new Set(assigned.subtopicIds);
        const byId = topicUnits.filter((u) => u.subtopicId && idSet.has(u.subtopicId));
        if (byId.length > 0) chosenUnits = byId;
      } else if (topicUnits.length > 0 && assigned.subTopic?.trim()) {
        const subTerms = assigned.subTopic.split(";").map((s) => s.trim().toLowerCase()).filter(Boolean);
        const byName = topicUnits.filter(
          (u) => subTerms.some(
            (term) => u.subTopic.toLowerCase().includes(term) || term.includes(u.subTopic.toLowerCase())
          )
        );
        if (byName.length > 0) chosenUnits = byName;
      }
      if (chosenUnits.length > 0) {
        const first = chosenUnits[0];
        unit = {
          ...first,
          subTopic: assigned.subTopic?.trim() && chosenUnits.length === 1 && !assigned.subtopicIds?.length ? assigned.subTopic.trim() : uniqueNonEmpty(chosenUnits.map((u) => u.subTopic)).join("; "),
          outcomes: uniqueNonEmpty(chosenUnits.flatMap((u) => u.outcomes)),
          activities: uniqueNonEmpty(chosenUnits.flatMap((u) => u.activities)),
          assessments: uniqueNonEmpty(chosenUnits.flatMap((u) => u.assessments)),
          aids: uniqueNonEmpty(chosenUnits.flatMap((u) => u.aids)),
          competences: uniqueNonEmpty(chosenUnits.flatMap((u) => u.competences)),
          values: uniqueNonEmpty(chosenUnits.flatMap((u) => u.values))
        };
      } else {
        unit = {
          ...unit,
          topic: assigned.topic,
          subTopic: assigned.subTopic?.trim() || assigned.topic,
          outcomes: assigned.subTopic?.trim() ? [] : unit.outcomes,
          activities: assigned.subTopic?.trim() ? [] : unit.activities
        };
      }
    }
    teachingIndex++;
    const primaryOutcome = unit.outcomes[0] || (isCbc ? `Demonstrate expected competence in ${unit.subTopic}.` : `Explain and apply key concepts of ${unit.subTopic}.`);
    const activities = unit.activities.length > 0 ? unit.activities : [
      `Teacher introduces ${unit.subTopic} using familiar local examples`,
      `Group/pair exploration task on ${unit.subTopic}`,
      "Individual written or practical exercise and class feedback"
    ];
    rows.push({
      week,
      date: dateRange,
      topic: unit.topic,
      subTopic: unit.subTopic,
      specificCompetences: isCbc ? unit.outcomes.join("; ") || primaryOutcome : "",
      specificOutcome: isCbc ? void 0 : unit.outcomes.join("; ") || primaryOutcome,
      content: unit.subTopic + noteSuffix,
      learningActivities: activities,
      expectedStandard: unit.outcomes.length > 0 ? `Learners demonstrate: ${unit.outcomes[0]}` : `Learners accurately complete tasks on ${unit.subTopic}.`,
      tlMethods: isCbc ? "Learner-centred inquiry, group discussion, think-pair-share, demonstration" : "Exposition, guided discovery, question and answer, supervised practice",
      tlMaterials: defaultMaterials(unit.aids),
      assessmentMethods: unit.assessments.join("; ") || "Oral questioning, observation checklist, exercise book check",
      references: `${unit.reference} (add Pupil's Book page)`,
      remarks: ""
    });
  }
  return {
    kind: "scheme",
    schoolName: input.profile.schoolName || "School Name",
    schoolLogoDataUrl: input.schoolLogoDataUrl,
    province: input.profile.province || "",
    district: input.profile.district || "",
    teacherName: input.profile.teacherName || "Teacher Name",
    tsNumber: input.profile.tsNumber || "",
    subject: input.subject,
    grade: input.grade,
    framework: input.framework,
    term: input.term,
    year: input.academicYear,
    weeksCount,
    lessonsPerWeek: input.lessonsPerWeek,
    availablePeriods: input.availablePeriods,
    termStartDate: input.termStartDate,
    rows
  };
}
function buildLessonPlanTemplate(input) {
  const units = flattenContext(input);
  const unit = units[0];
  const durationMinutes = Math.min(120, Math.max(20, Math.round(input.durationMinutes || 40)));
  const [d1, d2, d3, d4, d5] = buildLessonStageDurations(durationMinutes);
  const isCbc = input.framework === "CBC";
  const boys = input.profile.defaultBoys ?? 0;
  const girls = input.profile.defaultGirls ?? 0;
  const totalPupils = boys + girls;
  const outcomes = unit.outcomes.length > 0 ? unit.outcomes : [
    input.specificOutcome?.trim() || `Explain and apply the main concepts of ${unit.subTopic}.`
  ];
  const steps = [
    {
      contentStage: "Introduction & Hook",
      durationMinutes: d1,
      teacherActivity: `Greet learners, check readiness, and ask 2\u20133 prior-knowledge questions linking everyday life to ${unit.subTopic}. State the lesson focus clearly on the chalkboard.`,
      learnersActivity: "Respond to questions, share prior knowledge, and observe the lesson focus.",
      method: "Question & Answer / Brainstorming"
    },
    {
      contentStage: "Lesson Development (New Concept)",
      durationMinutes: d2,
      teacherActivity: `Present and demonstrate key ideas of ${unit.subTopic} step by step using ${defaultMaterials(unit.aids)}.${input.customNotes?.trim() ? ` Incorporate: ${input.customNotes.trim()}.` : ""}`,
      learnersActivity: "Listen actively, observe demonstrations, take brief notes, and ask clarifying questions.",
      method: isCbc ? "Guided Inquiry & Demonstration" : "Explanation & Demonstration"
    },
    {
      contentStage: "Guided Practice / Group Activity",
      durationMinutes: d3,
      teacherActivity: `Organize learners into small mixed-ability groups. Assign a practical task on ${unit.subTopic}, circulate to support groups, and check for misconceptions.`,
      learnersActivity: unit.activities[0] || `Collaborate in groups to work through examples on ${unit.subTopic} and present findings to the class.`,
      method: "Collaborative Group Work / Think-Pair-Share"
    },
    {
      contentStage: "Individual Application & Assessment",
      durationMinutes: d4,
      teacherActivity: `Assign short individual practice questions on ${unit.subTopic}. Mark selected samples and note learners needing remedial follow-up.`,
      learnersActivity: "Complete individual exercise in exercise books and make corrections.",
      method: "Individual Practice & Observation"
    },
    {
      contentStage: "Conclusion & Recap",
      durationMinutes: d5,
      teacherActivity: `Summarize the key points of ${unit.subTopic}, link back to the lesson ${isCbc ? "competence" : "outcome"}, and give homework instructions.`,
      learnersActivity: "State one key takeaway, ask final questions, and copy homework.",
      method: "Whole-Class Recap"
    }
  ];
  return {
    kind: "lesson_plan",
    schoolName: input.profile.schoolName || "School Name",
    schoolLogoDataUrl: input.schoolLogoDataUrl,
    teacherName: input.profile.teacherName || "Teacher Name",
    date: input.termStartDate || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
    time: "[Enter Lesson Time]",
    grade: input.grade,
    subject: input.subject,
    framework: input.framework,
    durationMinutes,
    noOfPupils: totalPupils > 0 ? `Boys: ${boys} | Girls: ${girls} | Total: ${totalPupils}` : "Boys: __ | Girls: __ | Total: __",
    topic: unit.topic,
    subTopic: unit.subTopic,
    learningOutcomes: outcomes,
    learningObjective: isCbc ? `By the end of the lesson, learners should demonstrate competence in: ${outcomes[0]}` : `By the end of the lesson, learners should be able to: ${outcomes[0]}`,
    lessonGoal: `Develop understanding and practical application of ${unit.subTopic}.`,
    rationale: `This lesson equips ${input.grade} learners with foundational knowledge and skills in ${unit.topic} (${input.framework}) applicable to everyday life in Zambia.`,
    prerequisiteKnowledge: `Learners have prior classroom or everyday experience relevant to ${unit.topic}.`,
    references: unit.reference,
    textbookReferences: `[Add ${input.subject} Pupil's Book & Teacher's Guide page numbers]`,
    teachingAids: defaultMaterials(unit.aids),
    steps,
    homeworkQuestions: [
      `1. List or explain two key ideas learned today about ${unit.subTopic}.`,
      `2. [Add 1\u20132 practice questions from the Pupil's Book on ${unit.subTopic}.]`
    ],
    homeworkInstructions: "Complete in your exercise book neatly before the next lesson.",
    homeworkDue: "Next lesson",
    assessment: unit.assessments.join("; ") || "Oral questions during introduction, group work observation, and individual exercise check.",
    conclusion: `Whole-class recap confirming mastery of ${unit.subTopic}.`,
    reflection: "[Record strengths, challenges, and follow-up actions after teaching]",
    inclusiveStrategies: [
      "Use clear chalkboard lettering and oral repetition for learners with visual/hearing needs.",
      "Pair learners strategically so everyone participates in group tasks."
    ],
    differentiatedActivities: [
      "Core task: complete standard class exercise independently.",
      "Guided support: provide worked example cards for learners needing extra scaffolding."
    ],
    remedialSuggestions: [
      `Hold a brief small-group review of ${unit.subTopic} using concrete local aids.`
    ],
    enrichmentActivities: [
      `Assign one real-life extension problem applying ${unit.subTopic} to local community life.`
    ],
    schemeId: input.schemeId,
    forecastId: input.forecastId,
    weekNumber: input.weekNumber,
    dayOfWeek: input.dayOfWeek
  };
}
function buildWeeklyForecastTemplate(input) {
  const units = flattenContext(input);
  const days = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"];
  const weekNum = Math.max(1, Math.round(input.weekNumber || 1));
  const startStr = input.termStartDate;
  let weekBeginning = "";
  let weekEnding = "";
  if (startStr) {
    const base = /* @__PURE__ */ new Date(`${startStr}T00:00:00`);
    if (!Number.isNaN(base.getTime())) {
      const mon = new Date(base);
      mon.setDate(base.getDate() + (weekNum - 1) * 7);
      const fri = new Date(mon);
      fri.setDate(mon.getDate() + 4);
      weekBeginning = mon.toISOString().slice(0, 10);
      weekEnding = fri.toISOString().slice(0, 10);
    }
  }
  const rows = days.map((day, idx) => {
    const unit = units[idx % units.length];
    return {
      day,
      topic: unit.topic,
      subTopic: unit.subTopic,
      specificOutcomes: unit.outcomes[idx % Math.max(1, unit.outcomes.length)] || `Cover ${unit.subTopic} (Part ${idx + 1}).`,
      teachingLearningMaterials: unit.aids.length > 0 ? unit.aids : ["Chalkboard", "Exercise books", "Pupil textbook"],
      references: [unit.reference],
      tlTechniquesStrategies: [
        idx === 4 ? "Recap, quiz & remedial review" : "Guided discovery & group work",
        "Question & answer"
      ],
      teachingAndLearningAids: unit.aids.length > 0 ? unit.aids : ["Charts", "Locally available aids"],
      recordsOfWork: "",
      remarks: ""
    };
  });
  return {
    kind: "weekly_forecast",
    schoolName: input.profile.schoolName || "School Name",
    schoolLogoDataUrl: input.schoolLogoDataUrl,
    teacherName: input.profile.teacherName || "Teacher Name",
    tsNumber: input.profile.tsNumber || "",
    weekBeginning: weekBeginning || "[Week Beginning]",
    weekEnding: weekEnding || "[Week Ending]",
    subject: input.subject,
    grade: input.grade,
    framework: input.framework,
    term: input.term,
    weekNumber: weekNum,
    year: input.academicYear,
    schemeId: input.schemeId,
    content: units.map((u) => u.subTopic).join(", "),
    suggestedActivities: uniqueNonEmpty(units.flatMap((u) => u.activities)).slice(0, 5),
    assessmentMethods: "Oral questioning, class exercise check, weekly recap quiz",
    rows
  };
}
function buildWorkPlanTemplate(input) {
  return {
    kind: "individual_work_plan",
    schoolName: input.profile.schoolName || "School Name",
    schoolLogoDataUrl: input.schoolLogoDataUrl,
    jobHolderName: input.profile.teacherName || "Teacher Name",
    workPlanPeriod: `${input.term}, ${input.academicYear}`,
    jobTitle: input.profile.jobTitle || "Teacher",
    tsNumber: input.profile.tsNumber || "",
    employeeNumber: input.profile.employeeNumber || "",
    departmentSection: input.profile.department || `${input.subject} Department`,
    jobPurpose: `Deliver quality ${input.framework}-aligned ${input.subject} instruction for ${input.grade} learners and maintain accurate school planning and assessment records.`,
    grade: input.grade,
    subject: input.subject,
    rows: [
      {
        keyResultArea: "1. Curriculum Planning & Preparation",
        principalAccountabilities: [
          `Prepare approved Schemes of Work, Weekly Forecasts, and Lesson Plans for ${input.grade} ${input.subject}.`,
          "Align all lessons to the official CDC syllabus."
        ],
        targetsPerformanceStandards: [
          "100% of term planning documents submitted on schedule.",
          "Lesson plans ready before each lesson delivery."
        ],
        scheduleOfActivities: [`Beginning of ${input.term} & weekly preparation`],
        rating: ""
      },
      {
        keyResultArea: "2. Teaching & Classroom Delivery",
        principalAccountabilities: [
          `Deliver ${input.lessonsPerWeek} structured lessons per week using learner-centred methods.`,
          "Support inclusive participation and use locally available teaching aids."
        ],
        targetsPerformanceStandards: [
          `At least ${Math.max(1, input.availablePeriods)} planned periods covered accurately.`,
          "Active learner participation observed during lessons."
        ],
        scheduleOfActivities: [`Weeks 1\u2013${input.weeksCount}, ${input.term}`],
        rating: ""
      },
      {
        keyResultArea: "3. Assessment & Remedial Support",
        principalAccountabilities: [
          "Conduct continuous class checks, mid-term tests, and end-of-term examinations.",
          "Provide targeted remedial exercises for struggling learners."
        ],
        targetsPerformanceStandards: [
          "Marked exercises returned timely with constructive feedback.",
          "Updated assessment mark sheets submitted on time."
        ],
        scheduleOfActivities: ["Continuous throughout the term"],
        rating: ""
      },
      {
        keyResultArea: "4. Records of Work & Reporting",
        principalAccountabilities: [
          "Maintain accurate Records of Work, attendance registers, and learner progress reports.",
          "Participate in departmental meetings and CPDs."
        ],
        targetsPerformanceStandards: [
          "Weekly Records of Work updated every Friday.",
          "All term reports completed accurately before school closes."
        ],
        scheduleOfActivities: ["Weekly & End of Term"],
        rating: ""
      }
    ],
    supervisorName: "[Head of Department / Supervisor]",
    countersigningOfficerName: "[Head Teacher]"
  };
}
function stripSyllabusCode(raw) {
  return String(raw || "").trim().replace(/^\d+(?:\.\d+)*\s*[-–:.]?\s*/, "").replace(
    /^(?:by the end of (?:the|this) lesson,?\s*)?(?:learners|pupils|students)\s+(?:should|will|shall|must)\s+(?:be able to\s+)?/i,
    ""
  ).replace(/\.+$/, "").trim();
}
function lowerFirst(value) {
  if (!value) return "";
  return value.charAt(0).toLowerCase() + value.slice(1);
}
function capFirst(value) {
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1);
}
function parseOutcomeParts(rawOutcome, fallbackSubTopic) {
  const cleanSub = stripSyllabusCode(fallbackSubTopic) || fallbackSubTopic.trim() || "this topic";
  const cleaned = stripSyllabusCode(rawOutcome);
  if (!cleaned) {
    return { verb: "explain", phrase: cleanSub, cleanSub };
  }
  const match = cleaned.match(
    /^(define|state|list|name|mention|identify|recogni[sz]e|locate|label|describe|explain|outline|illustrate|compare|contrast|distinguish|differentiate|calculate|compute|solve|find|add|subtract|multiply|divide|simplify|convert|measure|estimate|draw|sketch|construct|demonstrate|apply|use|show|classify|group|sort|analyse|analyze|evaluate|assess|justify|interpret|predict|formulate|create|design|write|read|summarise|summarize)\b\s+(.*)$/i
  );
  if (match) {
    return {
      verb: match[1].toLowerCase(),
      phrase: match[2].trim() || cleanSub,
      cleanSub
    };
  }
  return { verb: "", phrase: cleaned, cleanSub };
}
function phraseQuestionFromOutcome(params) {
  const { verb, phrase, cleanSub } = parseOutcomeParts(params.outcome, params.subTopic);
  const diff = params.difficulty || "standard";
  const lowerPhrase = lowerFirst(phrase);
  const capPhrase = capFirst(phrase);
  const idx = params.index;
  if (params.mode === "true_false") {
    const stems = [
      `State whether the following statement is TRUE or FALSE: Mastery of ${cleanSub} enables a learner to ${verb ? `${verb} ` : ""}${lowerPhrase}.`,
      `TRUE or FALSE: Under ${cleanSub}, learners are expected to correctly ${verb || "apply"} ${lowerPhrase}.`
    ];
    return stems[idx % stems.length];
  }
  if (params.mode === "fill_blank") {
    return `Complete the sentence: In ${cleanSub}, one key skill/concept is to __________________ (${verb ? `${verb} ` : ""}${lowerPhrase}).`;
  }
  if (params.mode === "mcq") {
    if (/(calculate|compute|solve|find|add|subtract|multiply|divide|simplify|convert|measure|estimate)/.test(verb)) {
      const stems2 = [
        `Which of the following is the correct result when you ${verb} ${lowerPhrase}?`,
        `[Insert numerical example] Correctly ${verb} ${lowerPhrase}. Which option shows the right answer?`
      ];
      return stems2[idx % stems2.length];
    }
    if (/(define|state|list|name|mention|identify|recogni|locate|label)/.test(verb)) {
      const stems2 = [
        `Which of the following best helps to ${verb} ${lowerPhrase}?`,
        `With reference to ${cleanSub}, which option correctly identifies ${lowerPhrase}?`
      ];
      return stems2[idx % stems2.length];
    }
    if (/(compare|contrast|distinguish|differentiate|classify|group|sort)/.test(verb)) {
      return `Which option correctly ${verb}s ${lowerPhrase} under ${cleanSub}?`;
    }
    const stems = [
      `Which statement BEST demonstrates the correct way to ${verb || "understand"} ${lowerPhrase}?`,
      `In ${cleanSub}, which of the following accurately applies ${lowerPhrase}?`
    ];
    return stems[idx % stems.length];
  }
  if (params.mode === "practical") {
    return `Practical Task (${cleanSub}): Using locally available materials, ${verb || "demonstrate"} ${lowerPhrase}. Record your steps and observation clearly.`;
  }
  if (params.mode === "competency_based") {
    return `Competency Scenario (${cleanSub}): In a real-life situation in your local Zambian community, show how you would ${verb || "apply"} ${lowerPhrase}. Explain the steps you used and why they work.`;
  }
  if (/(define|state|list|name|mention)/.test(verb)) {
    const stems = diff === "challenging" ? [`State clearly and give one practical example for ${lowerPhrase}.`] : [
      `${capFirst(verb)} ${lowerPhrase}.`,
      `With reference to ${cleanSub}, ${verb} the key points about ${lowerPhrase}.`
    ];
    return stems[idx % stems.length];
  }
  if (/(calculate|compute|solve|find|add|subtract|multiply|divide|simplify|convert|measure|estimate)/.test(verb)) {
    const stems = [
      `[Insert numbers/values] Show all your working clearly to ${verb} ${lowerPhrase}.`,
      `Using a local Zambian example, ${verb} ${lowerPhrase}. Show every step of your working.`
    ];
    return stems[idx % stems.length];
  }
  if (/(compare|contrast|distinguish|differentiate)/.test(verb)) {
    return `Clearly ${verb} ${lowerPhrase}. Give at least two valid points in your answer.`;
  }
  if (/(draw|sketch|construct|label)/.test(verb)) {
    return `${capFirst(verb)} a neat, clearly labelled diagram or illustration to show ${lowerPhrase}.`;
  }
  if (/(analyse|analyze|evaluate|assess|justify)/.test(verb)) {
    return `${capFirst(verb)} ${lowerPhrase}. Support your answer with at least two clear reasons or examples.`;
  }
  if (/(explain|describe|outline|illustrate|demonstrate|apply)/.test(verb)) {
    const stems = diff === "challenging" ? [
      `${capFirst(verb)} ${lowerPhrase} and illustrate your answer with a real-life Zambian example.`,
      `In detail, ${verb} how ${lowerPhrase} applies within ${cleanSub}.`
    ] : [
      `${capFirst(verb)} ${lowerPhrase}.`,
      `Briefly ${verb} ${lowerPhrase} using an example from ${cleanSub}.`
    ];
    return stems[idx % stems.length];
  }
  const fallbackStems = [
    `Explain clearly what is meant by ${capPhrase} in ${cleanSub}.`,
    `Describe one key way to apply ${lowerPhrase} in everyday life.`,
    `State two important facts about ${lowerPhrase} studied under ${cleanSub}.`
  ];
  return fallbackStems[idx % fallbackStems.length];
}
function buildAssessmentTemplate(input) {
  const units = flattenContext(input);
  const count = Math.min(500, Math.max(3, Math.round(input.questionCount || 10)));
  const totalMarks = Math.min(500, Math.max(count, Math.round(input.totalMarks || 50)));
  const difficulty = input.difficulty || "standard";
  const requestedTypes = uniqueNonEmpty(input.questionTypes ?? []);
  const useFlexible = requestedTypes.length > 0;
  const diagrams = input.includeDiagrams !== false ? buildDiagramsForTopic({
    subject: input.subject,
    topic: units[0]?.topic || input.topic,
    subTopic: units[0]?.subTopic || input.subTopic,
    outcomes: units.flatMap((u) => u.outcomes)
  }) : void 0;
  const targets = [];
  for (const unit of units) {
    if (unit.outcomes.length > 0) {
      for (const o of unit.outcomes) {
        targets.push({ unit, outcome: o });
      }
    } else if (unit.contentAreas.length > 0) {
      for (const c of unit.contentAreas) {
        targets.push({ unit, outcome: c });
      }
    } else {
      targets.push({ unit, outcome: unit.subTopic });
    }
  }
  const sectionACount = Math.max(2, Math.floor(count * 0.5));
  const sectionBCount = Math.max(2, count - sectionACount);
  const sectionAMarks = sectionACount;
  const sectionBMarks = Math.max(sectionBCount, totalMarks - sectionAMarks);
  const perBMark = Math.max(1, Math.floor(sectionBMarks / sectionBCount));
  const sectionA = Array.from({ length: sectionACount }, (_, idx) => {
    const target = targets[idx % targets.length];
    const cleanOutcome = stripSyllabusCode(target.outcome) || target.unit.subTopic;
    return {
      number: idx + 1,
      question: phraseQuestionFromOutcome({
        outcome: target.outcome,
        subTopic: target.unit.subTopic,
        mode: "mcq",
        index: idx,
        difficulty
      }),
      options: {
        A: `[Correct answer matching: ${cleanOutcome}]`,
        B: `[Distractor 1 \u2014 common misconception]`,
        C: `[Distractor 2 \u2014 incomplete answer]`,
        D: `[Distractor 3 \u2014 unrelated option]`
      },
      correctOption: "A",
      explanation: `Linked to ${target.unit.topic} \u2014 ${target.unit.subTopic} (${target.unit.reference}). Replace options A\u2013D with exact choices before printing.`
    };
  });
  const sectionB = Array.from({ length: sectionBCount }, (_, idx) => {
    const target = targets[(idx + sectionACount) % targets.length];
    const marks = idx === sectionBCount - 1 ? sectionBMarks - perBMark * (sectionBCount - 1) : perBMark;
    const contentHint = target.unit.contentAreas.length > 0 ? ` Key content: ${target.unit.contentAreas.join(", ")}.` : "";
    return {
      number: idx + 1,
      marks: Math.max(1, marks),
      prompt: phraseQuestionFromOutcome({
        outcome: target.outcome,
        subTopic: target.unit.subTopic,
        mode: "structured",
        index: idx,
        difficulty
      }),
      answerGuide: `Award marks for clearly addressing: ${stripSyllabusCode(target.outcome) || target.unit.subTopic}.${contentHint}`,
      explanation: `Syllabus reference: ${target.unit.reference} \xB7 Difficulty: ${difficulty}.`
    };
  });
  const flexibleItems = useFlexible ? Array.from({ length: count }, (_, idx) => {
    const qType = requestedTypes[idx % requestedTypes.length];
    const target = targets[idx % targets.length];
    const baseMarks = Math.floor(totalMarks / count);
    const marks = idx === count - 1 ? Math.max(1, totalMarks - baseMarks * (count - 1)) : Math.max(1, baseMarks);
    const cleanOutcome = stripSyllabusCode(target.outcome) || target.unit.subTopic;
    return {
      number: idx + 1,
      questionType: qType,
      marks,
      prompt: phraseQuestionFromOutcome({
        outcome: target.outcome,
        subTopic: target.unit.subTopic,
        mode: qType,
        index: idx,
        difficulty
      }),
      options: qType === "mcq" ? [
        `A. [Correct answer matching: ${cleanOutcome}]`,
        "B. [Distractor 1]",
        "C. [Distractor 2]",
        "D. [Distractor 3]"
      ] : qType === "true_false" ? ["TRUE", "FALSE"] : void 0,
      linkedOutcome: target.outcome,
      answerGuide: qType === "true_false" ? "Expected: TRUE (verify against your taught notes before printing)." : `Award up to ${marks} mark(s) for accurate points addressing: ${cleanOutcome}.`,
      markingScheme: `1 mark per valid point / step (${marks} mark${marks === 1 ? "" : "s"} total).`
    };
  }) : void 0;
  return {
    kind: "assessment",
    schoolName: input.profile.schoolName || "School Name",
    schoolLogoDataUrl: input.schoolLogoDataUrl,
    examTitle: `${input.grade} ${input.subject} \u2014 ${input.term} Assessment`,
    subject: input.subject,
    grade: input.grade,
    term: input.term,
    framework: input.framework,
    difficulty,
    questionTypes: useFlexible ? requestedTypes : void 0,
    durationLabel: totalMarks >= 60 ? "1 Hour 30 Minutes" : "1 Hour",
    totalMarks,
    instructions: [
      "Answer ALL questions clearly in the spaces or answer booklet provided.",
      "Show all your working for calculation or structured questions.",
      "Questions were phrased directly from your syllabus outcomes (no AI used) \u2014 review answer choices and insert numerical values where bracketed before printing."
    ],
    sectionAMarks,
    sectionBMarks,
    sectionA,
    sectionB,
    flexibleItems,
    diagrams
  };
}
function buildLessonNotesTemplate(input) {
  const units = flattenContext(input);
  const first = units[0];
  const isCbc = input.framework === "CBC";
  const allOutcomes = uniqueNonEmpty(units.flatMap((u) => u.outcomes));
  const allContent = uniqueNonEmpty(units.flatMap((u) => u.contentAreas));
  const allActivities = uniqueNonEmpty(units.flatMap((u) => u.activities));
  const allSkillsValues = uniqueNonEmpty([
    ...units.flatMap((u) => u.skillsValues),
    ...units.flatMap((u) => u.values),
    ...units.flatMap((u) => u.competences)
  ]);
  const allCrossCutting = uniqueNonEmpty(units.flatMap((u) => u.crossCuttingIssues));
  const allAids = uniqueNonEmpty(units.flatMap((u) => u.aids));
  const allRefs = uniqueNonEmpty(units.map((u) => u.reference));
  const objectiveHeading = isCbc ? "1. Specific Competences & Expected Standards" : "1. Specific Learning Outcomes";
  const keyConceptItems = [];
  for (const u of units) {
    keyConceptItems.push(`Topic: ${u.topic} \u2014 Sub-Topic: ${u.subTopic}`);
    if (u.contentAreas.length > 0) {
      for (const area of u.contentAreas) {
        keyConceptItems.push(`\u2022 ${area}`);
      }
    } else if (u.outcomes.length > 0) {
      for (const o of u.outcomes) {
        keyConceptItems.push(`\u2022 Key point: ${stripSyllabusCode(o)}`);
      }
    } else {
      keyConceptItems.push(
        `\u2022 [Add key definitions, rules, or core facts for ${u.subTopic} from the Pupil's Book]`
      );
    }
  }
  if (input.customNotes?.trim()) {
    keyConceptItems.push(`Teacher's note / local example: ${input.customNotes.trim()}`);
  }
  keyConceptItems.push(
    `\u2022 [Add textbook page definitions, diagrams, or worked formulas for learners to copy]`
  );
  const exampleItems = units.map((u, idx) => {
    const cleanFocus = stripSyllabusCode(u.outcomes[0] || u.subTopic);
    return `Example ${idx + 1} (${u.subTopic}): Demonstrate step by step how to ${lowerFirst(cleanFocus)} using familiar Zambian examples on the chalkboard.`;
  });
  const activityItems = allActivities.length > 0 ? allActivities : [
    `Pair / Group Discussion: Discuss key ideas of ${first.subTopic} and share one real-life example from your home or community.`,
    `Guided Chalkboard Practice: Call 2\u20133 volunteers to work through an example on ${first.subTopic} while the class checks.`,
    `Notebook Summary: Learners copy the main notes and highlight key terms neatly.`
  ];
  const reviewTargets = allOutcomes.length > 0 ? allOutcomes.slice(0, 5) : allContent.length > 0 ? allContent.slice(0, 5) : [first.subTopic];
  const reviewQuestions = reviewTargets.map(
    (target, idx) => `${idx + 1}. ${phraseQuestionFromOutcome({
      outcome: target,
      subTopic: first.subTopic,
      mode: "review",
      index: idx,
      difficulty: input.difficulty || "standard"
    })}`
  );
  const valuesItems = [];
  if (allSkillsValues.length > 0) {
    valuesItems.push(`Skills, Values & Competences: ${allSkillsValues.join("; ")}`);
  }
  if (allCrossCutting.length > 0) {
    valuesItems.push(`Cross-Cutting Issues: ${allCrossCutting.join("; ")}`);
  }
  if (valuesItems.length === 0) {
    valuesItems.push(
      "Core classroom values: Active participation, teamwork, neat presentation, and critical thinking."
    );
  }
  return {
    kind: "lesson_notes",
    schoolName: input.profile.schoolName || "School Name",
    schoolLogoDataUrl: input.schoolLogoDataUrl,
    teacherName: input.profile.teacherName || "Teacher Name",
    subject: input.subject,
    grade: input.grade,
    framework: input.framework,
    term: input.term,
    year: input.academicYear,
    topic: first.topic,
    subTopic: first.subTopic,
    title: `${input.grade} ${input.subject} \u2014 Lesson Notes: ${first.subTopic}`,
    subtitle: `${input.framework} \xB7 ${input.term} ${input.academicYear} \xB7 Built from Syllabus (No AI)`,
    summary: `Structured chalkboard lesson notes prepared directly from your selected ${input.framework} syllabus record(s) with no AI API calls. Click Edit to add textbook definitions, examples, or adjustments.`,
    diagrams: input.includeDiagrams !== false ? buildDiagramsForTopic({
      subject: input.subject,
      topic: first.topic,
      subTopic: first.subTopic,
      outcomes: allOutcomes
    }) : void 0,
    sections: [
      {
        heading: objectiveHeading,
        items: allOutcomes.length > 0 ? allOutcomes.map(
          (o) => isCbc ? o : `By the end of this lesson, learners should be able to: ${lowerFirst(stripSyllabusCode(o))}.`
        ) : [`Understand and apply key concepts of ${first.subTopic}.`]
      },
      {
        heading: "2. Key Concepts & Chalkboard Notes",
        items: keyConceptItems
      },
      {
        heading: "3. Worked Examples & Explanation Guide",
        items: exampleItems
      },
      {
        heading: "4. Learner Class Activity",
        items: activityItems
      },
      {
        heading: "5. Skills, Values & Cross-Cutting Issues",
        items: valuesItems
      },
      {
        heading: "6. Quick Exercise / Chalkboard Review Questions",
        items: reviewQuestions
      },
      {
        heading: "7. Teaching Aids & References",
        items: [
          `Teaching Aids: ${defaultMaterials(allAids)}`,
          `References: ${allRefs.join("; ")} (add Pupil's Book & Teacher's Guide page numbers)`
        ]
      }
    ],
    tableColumns: ["Sub-Topic", "Core Outcome / Competence", "Class Activity", "Quick Check"],
    tableRows: units.map((u, idx) => [
      u.subTopic,
      u.outcomes[0] ? stripSyllabusCode(u.outcomes[0]) : u.subTopic,
      u.activities[0] || `Guided discussion & notes on ${u.subTopic}`,
      phraseQuestionFromOutcome({
        outcome: u.outcomes[0] || u.subTopic,
        subTopic: u.subTopic,
        mode: "review",
        index: idx,
        difficulty: input.difficulty || "standard"
      })
    ])
  };
}
function makeStructuredHeader(input, kind, title, summary) {
  const units = flattenContext(input);
  const first = units[0];
  return {
    kind,
    schoolName: input.profile.schoolName || "School Name",
    schoolLogoDataUrl: input.schoolLogoDataUrl,
    teacherName: input.profile.teacherName || "Teacher Name",
    subject: input.subject,
    grade: input.grade,
    framework: input.framework,
    term: input.term,
    year: input.academicYear,
    topic: first.topic,
    subTopic: first.subTopic,
    title,
    subtitle: `${input.framework} \xB7 ${input.term} ${input.academicYear} \xB7 Built from Syllabus (No AI)`,
    summary
  };
}
function buildActivitySheetTemplate(input) {
  const units = flattenContext(input);
  const first = units[0];
  const allOutcomes = uniqueNonEmpty(units.flatMap((u) => u.outcomes));
  const allAids = uniqueNonEmpty(units.flatMap((u) => u.aids));
  const targets = allOutcomes.length > 0 ? allOutcomes.slice(0, 6) : uniqueNonEmpty(units.flatMap((u) => u.contentAreas)).slice(0, 6);
  const taskTargets = targets.length > 0 ? targets : [first.subTopic];
  const taskRows = taskTargets.map((target, idx) => {
    const mode = idx === 0 ? "Warm-Up (Oral / Pair)" : idx % 3 === 1 ? "Individual Written" : idx % 3 === 2 ? "Group / Practical" : "Extension Challenge";
    const prompt = phraseQuestionFromOutcome({
      outcome: target,
      subTopic: units[idx % units.length].subTopic,
      mode: idx % 3 === 2 ? "practical" : idx === taskTargets.length - 1 ? "competency_based" : "short_answer",
      index: idx,
      difficulty: input.difficulty || "standard"
    });
    const marks = idx === 0 ? "2" : mode === "Extension Challenge" ? "5" : "4";
    return [`Task ${idx + 1}`, prompt, mode, `[  / ${marks} ]`];
  });
  return {
    ...makeStructuredHeader(
      input,
      "activity_sheet",
      `${input.grade} ${input.subject} \u2014 Learner Activity Sheet: ${first.subTopic}`,
      `Printable learner worksheet phrased directly from your selected ${input.framework} syllabus outcomes (no AI used). Add specific textbook values where bracketed before copying.`
    ),
    sections: [
      {
        heading: "Learner Details & Instructions",
        items: [
          "Learner Name: ______________________________   Class / Stream: __________   Date: ____________",
          `Topic: ${first.topic}   |   Sub-Topic: ${first.subTopic}`,
          "Read each task carefully before writing. Show all your steps neatly and work respectfully during pair or group tasks."
        ]
      },
      {
        heading: "Materials Needed",
        items: allAids.length > 0 ? allAids : ["Exercise book / worksheet", "Pencil or pen", "Ruler", "Locally available materials as directed by the teacher"]
      },
      {
        heading: "Guided Response Space & Self-Check",
        items: [
          "Task 1 Notes: ____________________________________________________________________________",
          "Task 2\u20133 Working Space: __________________________________________________________________",
          "Self-Check: [ ] I completed all tasks   [ ] I checked my spelling/units   [ ] I can explain one key idea learned today."
        ]
      },
      {
        heading: "Teacher's Quick Feedback",
        items: [
          "Performance Level: [ ] Exceeding  [ ] Meeting  [ ] Approaching  [ ] Below Expected",
          "Comment / Next Step: _____________________________________________________________________"
        ]
      }
    ],
    tableColumns: ["Task", "Activity / Question", "Work Mode", "Score"],
    tableRows: taskRows
  };
}
function buildContentMapTemplate(input) {
  const units = flattenContext(input);
  const first = units[0];
  const allSkills = uniqueNonEmpty([
    ...units.flatMap((u) => u.skillsValues),
    ...units.flatMap((u) => u.values),
    ...units.flatMap((u) => u.competences)
  ]);
  const allCrossCutting = uniqueNonEmpty(units.flatMap((u) => u.crossCuttingIssues));
  const allRefs = uniqueNonEmpty(units.map((u) => u.reference));
  return {
    ...makeStructuredHeader(
      input,
      "content_map",
      `${input.grade} ${input.subject} \u2014 Content Map (${first.topic})`,
      `Curriculum concept hierarchy linking selected ${input.framework} topics, sub-topics, content areas, skills/values, cross-cutting issues, and assessment focus.`
    ),
    sections: [
      {
        heading: "1. Core Topic Overview",
        items: uniqueNonEmpty(units.map((u) => `${u.topic} \u2192 ${u.subTopic}`))
      },
      {
        heading: "2. Skills, Values & Competences Developed",
        items: allSkills.length > 0 ? allSkills : ["Critical thinking and problem solving", "Collaboration and communication", "Neatness, accuracy, and responsibility"]
      },
      {
        heading: "3. Cross-Cutting Issues & Real-Life Links",
        items: allCrossCutting.length > 0 ? allCrossCutting : [`[Link ${first.topic} to relevant Zambian cross-cutting issues such as environment, entrepreneurship, or health]`]
      },
      {
        heading: "4. Prior Knowledge & Progression Links",
        items: [
          `Builds on earlier ${input.subject} concepts introduced before ${first.topic}.`,
          `Prepares ${input.grade} learners for assessments and higher-grade applications of ${first.topic}.`,
          `Syllabus Reference(s): ${allRefs.join("; ")}`
        ]
      }
    ],
    tableColumns: [
      "Topic",
      "Sub-Topic",
      "Key Concepts / Content",
      input.framework === "CBC" ? "Competences & Values" : "Outcomes & Skills",
      "Assessment Focus"
    ],
    tableRows: units.map((u) => [
      u.topic,
      u.subTopic,
      u.contentAreas.join("; ") || u.outcomes.map((o) => stripSyllabusCode(o)).join("; ") || "[Add key concepts]",
      uniqueNonEmpty([...u.skillsValues, ...u.values, ...u.competences]).join("; ") || "Problem solving, accuracy",
      u.assessments.join("; ") || "Oral check, class exercise, practical task"
    ])
  };
}
function buildAnalysisGridTemplate(input) {
  const units = flattenContext(input);
  const first = units[0];
  const boys = input.profile.defaultBoys ?? 0;
  const girls = input.profile.defaultGirls ?? 0;
  const total = boys + girls;
  return {
    ...makeStructuredHeader(
      input,
      "analysis_grid",
      `${input.grade} ${input.subject} \u2014 Results Analysis Grid`,
      `Editable Zambian school results analysis sheet ready for entering actual test scores (no fake numbers invented). Enter learner counts per band and complete the remedial plan.`
    ),
    sections: [
      {
        heading: "1. Class & Assessment Summary (Fill In After Marking)",
        items: [
          `Assessment Title: [e.g., ${input.term} Mid-Term / End-of-Term Test]   |   Date Marked: ____________`,
          `Enrolled: Boys ${boys || "__"} | Girls ${girls || "__"} | Total ${total || "__"}   |   Sat: Boys __ | Girls __ | Total __   |   Absent: __`,
          "Highest Score: ____%   |   Lowest Score: ____%   |   Class Mean (Average): ____%   |   Pass Rate (\u226540%): ____%"
        ]
      },
      {
        heading: "2. Topic-Level Strengths & Weaknesses",
        items: units.map(
          (u) => `${u.subTopic}: Most learners mastered [___%]  |  Common error/gap: [________________]`
        )
      },
      {
        heading: "3. Action Plan & Remedial Follow-Up",
        items: [
          "Enrichment (75%\u2013100%): Assign peer-tutor roles and real-life extension tasks.",
          "Targeted Revision (40%\u201354%): Re-teach missed steps in short starter drills.",
          `Remedial Coaching (0%\u201339%): Schedule small-group support focused on ${first.subTopic} using concrete local aids.`,
          "Prepared by: ________________________   HOD Verification: ________________________   Date: ____________"
        ]
      }
    ],
    tableColumns: ["Performance Band", "Score Range", "Boys", "Girls", "Total", "% of Class", "Action Plan"],
    tableRows: [
      ["Distinction / Exceeding", "75% \u2013 100%", "", "", "", "", "Enrichment & leadership tasks"],
      ["Merit / Meeting", "55% \u2013 74%", "", "", "", "", "Continue guided practice"],
      ["Pass / Approaching", "40% \u2013 54%", "", "", "", "", "Targeted revision exercises"],
      ["Below Expected / Fail", "0% \u2013 39%", "", "", "", "", "Structured remedial support plan"],
      ["TOTAL LEARNERS SAT", "0% \u2013 100%", "", "", "", "100%", "Compare Boys vs Girls pass rates"]
    ]
  };
}
function buildSbaTemplate(input) {
  const units = flattenContext(input);
  const first = units[0];
  const totalMarks = Math.min(200, Math.max(10, Math.round(input.totalMarks || 20)));
  const isCbc = input.framework === "CBC";
  const taskPrompt = phraseQuestionFromOutcome({
    outcome: first.outcomes[0] || first.subTopic,
    subTopic: first.subTopic,
    mode: "competency_based",
    index: 0,
    difficulty: input.difficulty || "standard"
  });
  const halfMark = Math.max(1, Math.round(totalMarks * 0.25));
  const criterionMarks = [
    halfMark,
    Math.max(1, Math.round(totalMarks * 0.3)),
    Math.max(1, Math.round(totalMarks * 0.25)),
    Math.max(1, totalMarks - halfMark - Math.round(totalMarks * 0.3) - Math.round(totalMarks * 0.25))
  ];
  return {
    ...makeStructuredHeader(
      input,
      "sba",
      `${input.grade} ${input.subject} \u2014 School Based Assessment (SBA)`,
      `Structured ${input.framework} School Based Assessment task, evidence checklist, 4-level marking rubric, and moderation timeline built from your selected syllabus record.`
    ),
    sections: [
      {
        heading: "1. Assessment Task Overview",
        items: [
          `Topic: ${first.topic}   |   Sub-Topic: ${first.subTopic}   |   Total Marks: ${totalMarks}`,
          `${isCbc ? "Target Competence" : "Target Outcome"}: ${first.outcomes[0] || `Demonstrate practical mastery of ${first.subTopic}.`}`,
          `Task Prompt: ${taskPrompt}`
        ]
      },
      {
        heading: "2. Required Learner Evidence / Artifacts",
        items: [
          "[ ] Completed worksheet, project sheet, or practical observation record",
          "[ ] Evidence of working steps, drawings, or community examples",
          "[ ] Short oral or written reflection explaining what was learned"
        ]
      },
      {
        heading: "3. Administration & Moderation Timeline",
        items: [
          "Briefing & Launch Date: [Enter Date]   |   Check-in / Drafting Date: [Enter Date]",
          "Final Submission Date: [Enter Date]   |   Internal Moderation (HOD): [Enter Date]",
          "Recording: Enter final verified marks on the official SBA composite mark sheet."
        ]
      },
      {
        heading: "4. Verification & Sign-Off",
        items: [
          `Subject Teacher: ${input.profile.teacherName || "________________"}   Signature: ____________   Date: __________`,
          "HOD / Moderator: ________________________   Signature: ____________   Date: __________"
        ]
      }
    ],
    tableColumns: [
      "Criterion (Max Marks)",
      "Exceeding (4)",
      "Meeting (3)",
      "Approaching (2)",
      "Below Expected (1)"
    ],
    tableRows: [
      [
        `Understanding of Concept (${criterionMarks[0]})`,
        "Accurate, thorough grasp of key concepts.",
        "Clear understanding with minor gaps.",
        "Partial understanding; needs prompts.",
        "Limited grasp; requires re-teaching."
      ],
      [
        `Application / Working (${criterionMarks[1]})`,
        "Applies steps independently and accurately.",
        "Applies steps correctly in most parts.",
        "Applies some steps with guidance.",
        "Struggles to apply required steps."
      ],
      [
        `Evidence & Presentation (${criterionMarks[2]})`,
        "Neat, complete, well-labelled evidence.",
        "Complete and mostly well organized.",
        "Incomplete or needs clearer layout.",
        "Minimal or unclear evidence."
      ],
      [
        `Reflection / Communication (${criterionMarks[3]})`,
        "Explains reasoning clearly with examples.",
        "Gives clear basic explanation.",
        "Brief explanation with prompts.",
        "Unable to explain steps clearly."
      ]
    ]
  };
}
function buildRecordsOfWorkTemplate(input) {
  const scheme = buildSchemeTemplate(input);
  const first = scheme.rows.find((r) => !r.isMilestoneRow) || scheme.rows[0];
  const weeksCount = scheme.rows.length;
  return {
    ...makeStructuredHeader(
      input,
      "records_of_work",
      `${input.grade} ${input.subject} \u2014 Records of Work (${input.term} ${input.academicYear})`,
      `Full ${weeksCount}-week termly Records of Work synced with your selected syllabus, dates, per-week subtopics, and Mid-Term / End-of-Term milestones. Update Status and Remarks every Friday after teaching.`
    ),
    sections: [
      {
        heading: "1. Term Coverage Tracking Summary",
        items: [
          `Teacher: ${input.profile.teacherName || "________________"}   |   TS No.: ${input.profile.tsNumber || "________"}   |   Periods/Week: ${input.lessonsPerWeek}`,
          `Planned Weeks: ${weeksCount}   |   Planned Periods: ${input.availablePeriods}   |   Starting Topic: ${first?.topic || input.topic}`,
          "Complete Status weekly: Taught / Partially Taught / Carried Forward / Revision / Assessment."
        ]
      },
      {
        heading: "2. Remedial & Catch-Up Log",
        items: [
          "Missed Lessons / Interruptions: [Record public holidays, sports days, or meetings and catch-up date]",
          "Learners Needing Support: [List sub-topics and small-group remedial schedule]",
          "End-of-Term HOD Remarks: _________________________________________________________________"
        ]
      }
    ],
    tableColumns: ["Week & Dates", "Topic & Sub-Topic", "Work Covered / Outcomes", "Status", "Remarks / Remedial", "HOD Sign"],
    tableRows: scheme.rows.map((row) => [
      `Week ${row.week}${row.date ? ` (${row.date})` : ""}`,
      row.isMilestoneRow ? row.milestoneLabel || row.topic : `${row.topic} \u2014 ${row.subTopic}`,
      (input.framework === "CBC" ? row.specificCompetences : row.specificOutcome) || row.content || "",
      row.isMilestoneRow ? "Scheduled" : "Planned",
      "",
      ""
    ])
  };
}
function buildTeachingResourcesTemplate(input) {
  const units = flattenContext(input);
  const first = units[0];
  const allAids = uniqueNonEmpty(units.flatMap((u) => u.aids));
  const allRefs = uniqueNonEmpty(units.map((u) => u.reference));
  const resourceRows = units.map((u) => {
    const aids = u.aids.length > 0 ? u.aids : ["Chalkboard", "Manila chart", "Locally available concrete aids"];
    return [
      u.subTopic,
      aids.join("; "),
      u.aids.length > 0 ? "School / Local Community" : "Teacher-improvised (low cost)",
      "[ ] Ready"
    ];
  });
  return {
    ...makeStructuredHeader(
      input,
      "teaching_resources",
      `${input.grade} ${input.subject} \u2014 Teaching & Learning Resources`,
      `Practical, low-cost resource planning checklist drawn from your selected ${input.framework} syllabus records, highlighting locally available Zambian classroom materials and inclusive alternatives.`
    ),
    sections: [
      {
        heading: "1. Locally Available & Improvised Materials",
        items: allAids.length > 0 ? allAids : ["Bottle tops, stones, or sticks for counting/grouping", "Cardboard cutouts and scrap paper", "Recycled containers and local market samples"]
      },
      {
        heading: "2. Visual Charts & Chalkboard Diagrams",
        items: units.map(
          (u) => `Manila chart / chalkboard visual: Key terms, steps, and summary diagram for ${u.subTopic}`
        )
      },
      {
        heading: "3. Inclusive & Low-Resource Alternatives",
        items: [
          "Use large high-contrast lettering on charts and chalkboard for learners with low vision.",
          "Provide tactile/concrete objects so learners can touch, sort, and verify concepts directly.",
          "Prepare one shared group set per 5\u20136 learners when school supplies are limited."
        ]
      },
      {
        heading: "4. Textbook & Syllabus References",
        items: [
          `Official Syllabus: ${allRefs.join("; ")}`,
          `[Add ${input.subject} ${input.grade} Pupil's Book & Teacher's Guide titles and page numbers]`
        ]
      }
    ],
    tableColumns: ["Sub-Topic", "Resource / Material Needed", "Source (Local / School)", "Preparation Check"],
    tableRows: resourceRows
  };
}
function buildStructuredToolTemplate(input, kind) {
  switch (kind) {
    case "lesson_notes":
      return buildLessonNotesTemplate(input);
    case "activity_sheet":
      return buildActivitySheetTemplate(input);
    case "content_map":
      return buildContentMapTemplate(input);
    case "analysis_grid":
      return buildAnalysisGridTemplate(input);
    case "sba":
      return buildSbaTemplate(input);
    case "records_of_work":
      return buildRecordsOfWorkTemplate(input);
    case "teaching_resources":
      return buildTeachingResourcesTemplate(input);
  }
}
function buildDocumentFromTemplate(input) {
  switch (input.type) {
    case "scheme":
      return buildSchemeTemplate(input);
    case "lesson_plan":
      return buildLessonPlanTemplate(input);
    case "weekly_forecast":
      return buildWeeklyForecastTemplate(input);
    case "individual_work_plan":
      return buildWorkPlanTemplate(input);
    case "assessment":
      return buildAssessmentTemplate(input);
    default:
      return buildStructuredToolTemplate(input, input.type);
  }
}

// server.ts
var __filename = fileURLToPath2(import.meta.url);
var __dirname = path6.dirname(__filename);
dotenv.config({ path: path6.resolve(__dirname, ".env") });
dotenv.config();
var RAW_PORT = (process.env.PORT || "").trim();
var PORT = RAW_PORT ? /^\d+$/.test(RAW_PORT) ? Number(RAW_PORT) : RAW_PORT : 3e3;
var MODEL_NAME = "gemini-helium";
async function verifyAppCaller(req) {
  const { token, viaCookie } = extractSessionToken(req);
  if (!token) return null;
  if (!verifyCsrfIfCookie(req, viaCookie)) return null;
  const user = await appDb.validateSession(token);
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email,
    emailVerified: true,
    isAdmin: user.role === "admin"
  };
}
function stripJsonCodeFences(raw) {
  return raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}
function getThinkingLevelForDocType(docType) {
  if (docType === "scheme" || docType === "assessment" || docType === "individual_work_plan" || docType === "analysis_grid" || docType === "sba") {
    return "medium";
  }
  return "low";
}
var ALLOWED_DOC_TYPES = [
  "individual_work_plan",
  "scheme",
  "lesson_plan",
  "weekly_forecast",
  "assessment",
  "lesson_notes",
  "activity_sheet",
  "content_map",
  "analysis_grid",
  "sba",
  "records_of_work",
  "teaching_resources"
];
var ALLOWED_FRAMEWORKS = ["CBC", "OBC"];
var ALLOWED_TERMS = ["Term 1", "Term 2", "Term 3"];
var ALLOWED_UPLOAD_EXTS = /* @__PURE__ */ new Set([".pdf", ".docx", ".xlsx"]);
var ALLOWED_UPLOAD_MIMES = /* @__PURE__ */ new Set([
  "",
  "application/pdf",
  "application/x-pdf",
  "application/acrobat",
  "application/vnd.pdf",
  "text/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "application/zip",
  "application/x-zip-compressed",
  "application/octet-stream"
  // Some browsers/mobile OSes send this for pdf/docx/xlsx
]);
var upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024
    // 20 MB
  },
  fileFilter: (_req, file, cb) => {
    const ext = path6.extname(file.originalname || "").toLowerCase();
    if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
      cb(new Error("Only PDF (.pdf), Word (.docx), and Excel (.xlsx) files are allowed."));
      return;
    }
    const normalizedMime = String(file.mimetype || "").toLowerCase().trim();
    if (normalizedMime && !ALLOWED_UPLOAD_MIMES.has(normalizedMime)) {
      cb(
        new Error(
          `Unsupported file MIME type ("${normalizedMime}") for ${ext} upload. Please upload a standard PDF, DOCX, or XLSX file.`
        )
      );
      return;
    }
    cb(null, true);
  }
});
function clampStr(value, maxLen, fallback = "") {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLen);
}
function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}
function sanitizeLogoDataUrl(value) {
  if (typeof value !== "string") return void 0;
  const trimmed = value.trim();
  if (!trimmed) return void 0;
  if (trimmed.length > 45e4) return void 0;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  return void 0;
}
var cachedAiClient = null;
function getAiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY" || apiKey.length < 20 || /^\d+$/.test(apiKey)) {
    return null;
  }
  if (cachedAiClient && cachedAiClient.apiKey === apiKey) {
    return cachedAiClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
  cachedAiClient = { apiKey, client };
  return client;
}
function isTransientError(err) {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return msg.includes("503") || msg.includes("UNAVAILABLE") || msg.includes("overloaded") || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("ECONNRESET") || msg.includes("ETIMEDOUT") || msg.includes("fetch failed");
}
async function withRetry(fn, maxAttempts = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientError(err)) {
        const delayMs = Math.min(6e3, 900 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 350));
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}
function formatWeekDateRange(termStartDate, weekIndex) {
  if (!termStartDate) return `Week ${weekIndex + 1}`;
  const start = /* @__PURE__ */ new Date(`${termStartDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return `Week ${weekIndex + 1}`;
  const monday = new Date(start);
  monday.setDate(start.getDate() + weekIndex * 7);
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  const fmt = (d) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  return `${fmt(monday)} \u2013 ${fmt(friday)}`;
}
function buildSystemInstruction(framework) {
  const frameworkGuidance = framework === "CBC" ? "Follow the Zambia Education Curriculum Framework (Competence-Based Curriculum - CBC) by the Curriculum Development Centre (CDC) and Ministry of Education (MoE). Use CBC terminology: Specific Competences, Learning Activities, Expected Standards, Core Values, Cross-Cutting Issues, and learner-centred inquiry pedagogies. Never use obsolete OBC phrasing where CBC applies." : "Follow the Zambian Outcome-Based Curriculum (OBC) by CDC and the Ministry of Education (MoE). Use OBC terminology: Specific Learning Outcomes, Instructional Objectives, Lesson Goals, Prerequisite Knowledge, and structured teacher-guided progression. Never substitute CBC terms when OBC is selected.";
  return [
    "You are an expert Zambian Ministry of Education (MoE) Curriculum Specialist and Senior Examiner.",
    frameworkGuidance,
    "STRICT CURRICULUM GROUNDING RULE: When official curriculum records or upstream planning documents (Scheme of Work, Weekly Forecast, Lesson Plan) are provided in the prompt, you MUST align strictly to those provided topics, subtopics, topic codes, and specific learning outcomes/competencies. Do NOT invent, rename, or fabricate official curriculum topics or syllabus codes.",
    "ZAMBIAN PERSONALISATION & INCLUSION: Tailor every document to the selected grade level using locally available Zambian teaching aids (bottle tops, sticks, manila charts, chalkboard, local market items, school garden plots), authentic Zambian examples (Kwacha ZMW / K, districts, local agriculture, civic life), inclusive teaching strategies for diverse/SEN learners, differentiated learner activities, remedial teaching suggestions for struggling learners, enrichment tasks for fast finishers, and competency-based assessment checks.",
    "Keep output formal, practical, ready-to-print for Head Teacher / HOD inspection, and completely free of markdown asterisks inside JSON fields."
  ].join(" ");
}
function formatCurriculumContextBlock(ctx) {
  if (!ctx || ctx.topics.length === 0) return "";
  const lines = [
    "--- OFFICIAL CENTRAL CURRICULUM DATABASE CONTEXT (LOCKED REFERENCE) ---",
    `Framework: ${ctx.framework} | Grade: ${ctx.grade} | Subject: ${ctx.subject}`
  ];
  for (const t of ctx.topics.slice(0, 60)) {
    lines.push(
      `TOPIC [${t.code || "REF"}]: ${t.topic} (Source: ${t.sourceReference})`
    );
    if (t.competences.length) lines.push(`  Core Competences: ${t.competences.join(", ")}`);
    if (t.values.length) lines.push(`  Values: ${t.values.join(", ")}`);
    if (t.crossCuttingIssues.length) lines.push(`  Cross-Cutting Issues: ${t.crossCuttingIssues.join(", ")}`);
    if (t.recommendedAids.length) lines.push(`  Recommended Aids: ${t.recommendedAids.join(", ")}`);
    for (const s of t.subtopics.slice(0, 30)) {
      lines.push(`  SUBTOPIC [${s.code || "SUB"}]: ${s.title}`);
      for (const o of s.outcomes.slice(0, 25)) {
        lines.push(`    OUTCOME/COMPETENCY [${o.code || "OUT"}]: ${o.description}`);
        if (o.contentAreas.length) lines.push(`      Content: ${o.contentAreas.join("; ")}`);
        if (o.skillsValues.length) lines.push(`      Skills/Values: ${o.skillsValues.join("; ")}`);
        if (o.suggestedActivities.length) lines.push(`      Suggested Activities: ${o.suggestedActivities.join("; ")}`);
        if (o.assessmentGuidelines.length) lines.push(`      Assessment Guidelines: ${o.assessmentGuidelines.join("; ")}`);
      }
    }
  }
  lines.push("--- END OF OFFICIAL CURRICULUM CONTEXT ---");
  return lines.join("\n");
}
function getSchemaForDocType(type) {
  if (type === "individual_work_plan") {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        schoolName: { type: "string" },
        jobHolderName: { type: "string" },
        workPlanPeriod: { type: "string" },
        jobTitle: { type: "string" },
        tsNumber: { type: "string" },
        employeeNumber: { type: "string" },
        departmentSection: { type: "string" },
        jobPurpose: { type: "string" },
        grade: { type: "string" },
        subject: { type: "string" },
        rows: {
          type: "array",
          items: {
            type: "object",
            properties: {
              keyResultArea: { type: "string" },
              principalAccountabilities: { type: "array", items: { type: "string" } },
              targetsPerformanceStandards: { type: "array", items: { type: "string" } },
              scheduleOfActivities: { type: "array", items: { type: "string" } },
              rating: { type: "string" }
            },
            required: [
              "keyResultArea",
              "principalAccountabilities",
              "targetsPerformanceStandards",
              "scheduleOfActivities",
              "rating"
            ]
          }
        },
        supervisorName: { type: "string" },
        countersigningOfficerName: { type: "string" }
      },
      required: [
        "kind",
        "schoolName",
        "jobHolderName",
        "workPlanPeriod",
        "jobTitle",
        "tsNumber",
        "employeeNumber",
        "departmentSection",
        "jobPurpose",
        "grade",
        "subject",
        "rows",
        "supervisorName",
        "countersigningOfficerName"
      ]
    };
  }
  if (type === "scheme") {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        schoolName: { type: "string" },
        province: { type: "string" },
        district: { type: "string" },
        teacherName: { type: "string" },
        tsNumber: { type: "string" },
        subject: { type: "string" },
        grade: { type: "string" },
        framework: { type: "string" },
        term: { type: "string" },
        year: { type: "string" },
        weeksCount: { type: "integer" },
        lessonsPerWeek: { type: "integer" },
        availablePeriods: { type: "integer" },
        rows: {
          type: "array",
          items: {
            type: "object",
            properties: {
              week: { type: "integer" },
              date: { type: "string" },
              isMilestoneRow: { type: "boolean" },
              milestoneLabel: { type: "string" },
              topic: { type: "string" },
              subTopic: { type: "string" },
              specificOutcome: { type: "string" },
              specificCompetences: { type: "string" },
              content: { type: "string" },
              learningActivities: { type: "array", items: { type: "string" } },
              expectedStandard: { type: "string" },
              tlMethods: { type: "string" },
              tlMaterials: { type: "string" },
              assessmentMethods: { type: "string" },
              references: { type: "string" },
              remarks: { type: "string" }
            },
            required: [
              "week",
              "date",
              "isMilestoneRow",
              "milestoneLabel",
              "topic",
              "subTopic",
              "specificOutcome",
              "specificCompetences",
              "content",
              "learningActivities",
              "expectedStandard",
              "tlMethods",
              "tlMaterials",
              "assessmentMethods",
              "references",
              "remarks"
            ]
          }
        }
      },
      required: [
        "kind",
        "schoolName",
        "province",
        "district",
        "teacherName",
        "tsNumber",
        "subject",
        "grade",
        "framework",
        "term",
        "year",
        "rows"
      ]
    };
  }
  if (type === "lesson_plan") {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        schoolName: { type: "string" },
        teacherName: { type: "string" },
        date: { type: "string" },
        time: { type: "string" },
        grade: { type: "string" },
        subject: { type: "string" },
        framework: { type: "string" },
        durationMinutes: { type: "integer" },
        noOfPupils: { type: "string" },
        topic: { type: "string" },
        subTopic: { type: "string" },
        learningOutcomes: { type: "array", items: { type: "string" } },
        learningObjective: { type: "string" },
        lessonGoal: { type: "string" },
        rationale: { type: "string" },
        prerequisiteKnowledge: { type: "string" },
        references: { type: "string" },
        textbookReferences: { type: "string" },
        teachingAids: { type: "string" },
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              contentStage: { type: "string" },
              durationMinutes: { type: "integer" },
              teacherActivity: { type: "string" },
              learnersActivity: { type: "string" },
              method: { type: "string" }
            },
            required: [
              "contentStage",
              "durationMinutes",
              "teacherActivity",
              "learnersActivity",
              "method"
            ]
          }
        },
        homeworkQuestions: { type: "array", items: { type: "string" } },
        homeworkInstructions: { type: "string" },
        homeworkDue: { type: "string" },
        assessment: { type: "string" },
        conclusion: { type: "string" },
        reflection: { type: "string" },
        inclusiveStrategies: { type: "array", items: { type: "string" } },
        differentiatedActivities: { type: "array", items: { type: "string" } },
        remedialSuggestions: { type: "array", items: { type: "string" } },
        enrichmentActivities: { type: "array", items: { type: "string" } }
      },
      required: [
        "kind",
        "schoolName",
        "teacherName",
        "date",
        "time",
        "grade",
        "subject",
        "framework",
        "durationMinutes",
        "noOfPupils",
        "topic",
        "subTopic",
        "learningOutcomes",
        "learningObjective",
        "lessonGoal",
        "rationale",
        "prerequisiteKnowledge",
        "references",
        "textbookReferences",
        "teachingAids",
        "steps",
        "homeworkQuestions",
        "homeworkInstructions",
        "homeworkDue",
        "assessment",
        "conclusion",
        "reflection",
        "inclusiveStrategies",
        "differentiatedActivities",
        "remedialSuggestions",
        "enrichmentActivities"
      ]
    };
  }
  if (type === "weekly_forecast") {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        schoolName: { type: "string" },
        teacherName: { type: "string" },
        tsNumber: { type: "string" },
        weekBeginning: { type: "string" },
        weekEnding: { type: "string" },
        subject: { type: "string" },
        grade: { type: "string" },
        framework: { type: "string" },
        term: { type: "string" },
        weekNumber: { type: "integer" },
        year: { type: "string" },
        content: { type: "string" },
        suggestedActivities: { type: "array", items: { type: "string" } },
        assessmentMethods: { type: "string" },
        rows: {
          type: "array",
          items: {
            type: "object",
            properties: {
              day: { type: "string" },
              topic: { type: "string" },
              subTopic: { type: "string" },
              specificOutcomes: { type: "string" },
              teachingLearningMaterials: { type: "array", items: { type: "string" } },
              references: { type: "array", items: { type: "string" } },
              tlTechniquesStrategies: { type: "array", items: { type: "string" } },
              teachingAndLearningAids: { type: "array", items: { type: "string" } },
              recordsOfWork: { type: "string" },
              remarks: { type: "string" }
            },
            required: [
              "day",
              "topic",
              "subTopic",
              "specificOutcomes",
              "teachingLearningMaterials",
              "references",
              "tlTechniquesStrategies",
              "teachingAndLearningAids",
              "recordsOfWork",
              "remarks"
            ]
          }
        }
      },
      required: [
        "kind",
        "schoolName",
        "teacherName",
        "tsNumber",
        "weekBeginning",
        "weekEnding",
        "subject",
        "grade",
        "framework",
        "term",
        "weekNumber",
        "year",
        "content",
        "suggestedActivities",
        "assessmentMethods",
        "rows"
      ]
    };
  }
  if (type === "assessment") {
    return {
      type: "object",
      properties: {
        kind: { type: "string" },
        schoolName: { type: "string" },
        examTitle: { type: "string" },
        subject: { type: "string" },
        grade: { type: "string" },
        term: { type: "string" },
        durationLabel: { type: "string" },
        totalMarks: { type: "integer" },
        instructions: { type: "array", items: { type: "string" } },
        sectionAMarks: { type: "integer" },
        sectionBMarks: { type: "integer" },
        sectionA: {
          type: "array",
          items: {
            type: "object",
            properties: {
              number: { type: "integer" },
              question: { type: "string" },
              options: {
                type: "object",
                properties: {
                  A: { type: "string" },
                  B: { type: "string" },
                  C: { type: "string" },
                  D: { type: "string" }
                },
                required: ["A", "B", "C", "D"]
              },
              correctOption: { type: "string" },
              explanation: { type: "string" }
            },
            required: ["number", "question", "options", "correctOption", "explanation"]
          }
        },
        sectionB: {
          type: "array",
          items: {
            type: "object",
            properties: {
              number: { type: "integer" },
              marks: { type: "integer" },
              prompt: { type: "string" },
              answerGuide: { type: "string" },
              explanation: { type: "string" }
            },
            required: ["number", "marks", "prompt", "answerGuide", "explanation"]
          }
        },
        flexibleItems: {
          type: "array",
          items: {
            type: "object",
            properties: {
              number: { type: "integer" },
              questionType: { type: "string" },
              marks: { type: "integer" },
              prompt: { type: "string" },
              options: { type: "array", items: { type: "string" } },
              linkedOutcome: { type: "string" },
              answerGuide: { type: "string" },
              markingScheme: { type: "string" }
            },
            required: [
              "number",
              "questionType",
              "marks",
              "prompt",
              "linkedOutcome",
              "answerGuide",
              "markingScheme"
            ]
          }
        },
        diagrams: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              caption: { type: "string" },
              svg: { type: "string" }
            },
            required: ["title", "caption", "svg"]
          }
        }
      },
      required: [
        "kind",
        "schoolName",
        "examTitle",
        "subject",
        "grade",
        "term",
        "durationLabel",
        "totalMarks",
        "instructions",
        "sectionAMarks",
        "sectionBMarks",
        "sectionA",
        "sectionB",
        "flexibleItems"
      ]
    };
  }
  return {
    type: "object",
    properties: {
      kind: { type: "string" },
      schoolName: { type: "string" },
      teacherName: { type: "string" },
      subject: { type: "string" },
      grade: { type: "string" },
      framework: { type: "string" },
      term: { type: "string" },
      year: { type: "string" },
      topic: { type: "string" },
      subTopic: { type: "string" },
      title: { type: "string" },
      subtitle: { type: "string" },
      summary: { type: "string" },
      sections: {
        type: "array",
        items: {
          type: "object",
          properties: {
            heading: { type: "string" },
            items: { type: "array", items: { type: "string" } }
          },
          required: ["heading", "items"]
        }
      },
      tableColumns: { type: "array", items: { type: "string" } },
      tableRows: {
        type: "array",
        items: { type: "array", items: { type: "string" } }
      },
      diagrams: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            caption: { type: "string" },
            svg: { type: "string" }
          },
          required: ["title", "caption", "svg"]
        }
      }
    },
    required: [
      "kind",
      "schoolName",
      "teacherName",
      "subject",
      "grade",
      "framework",
      "term",
      "year",
      "topic",
      "subTopic",
      "title",
      "subtitle",
      "summary",
      "sections",
      "tableColumns",
      "tableRows"
    ]
  };
}
function buildGenerationPrompt(payload) {
  const {
    type,
    framework,
    grade,
    subject,
    topic,
    subTopic,
    specificOutcome = "",
    assessmentSchedule = "Week 5 Mid-Term & Weeks 12\u201313 End-of-Term Exams",
    weeksCount = 13,
    lessonsPerWeek = 5,
    availablePeriods = 65,
    termStartDate = "",
    weekNumber = 7,
    durationMinutes = 40,
    eczLevel = "End-of-Term Assessment",
    totalMarks = 50,
    classroomContext,
    customNotes,
    curriculumContext,
    profile
  } = payload;
  const activeTerm = profile.currentTerm || "Term 1";
  const contextBlock = classroomContext.length > 0 ? `Classroom constraints & pedagogy preferences: ${classroomContext.join(", ")}.` : "";
  const notesBlock = customNotes ? `Additional teacher notes: ${customNotes}` : "";
  const officialContext = formatCurriculumContextBlock(curriculumContext);
  if (type === "individual_work_plan") {
    return `Generate an official Zambian INDIVIDUAL WORK PLAN (for staff appraisal) in JSON.
School: ${profile.schoolName}.
Job Holder Name: ${profile.teacherName}, Job Title: ${profile.jobTitle || "CLASS TEACHER"}, TS No: ${profile.tsNumber}, Employee No: ${profile.employeeNumber || ""}, Department/Section: ${profile.department}.
Work Plan Period: 1ST JANUARY ${profile.academicYear} TO 31ST DECEMBER ${profile.academicYear}.
Grade/Class Focus: ${grade}, Subject Focus: ${subject}.
Job Purpose: "To teach effectively in order to impart relevant knowledge, skills, values and attitudes to learners."
Include 4 exact Key Result Area rows: "PLANNING", "TEACHING", "CLASS MANAGEMENT", and "ASSESSMENT".
Each row must list concise, realistic Principal Accountabilities, measurable Targets/Performance Standards for ${profile.academicYear} (${grade}, ${subject}), and Schedule of Activities. Leave rating as "". Leave supervisorName as "" and countersigningOfficerName as "Head Teacher".
${officialContext}
${contextBlock} ${notesBlock}`;
  }
  if (type === "scheme") {
    const weekDates = Array.from(
      { length: weeksCount },
      (_, i) => `Week ${i + 1}: ${formatWeekDateRange(termStartDate, i)}`
    ).join("; ");
    const weeklyPlan = Array.isArray(payload.weeklyTopicPlan) ? payload.weeklyTopicPlan.filter((w) => w && w.week >= 1 && w.week <= weeksCount && w.topic.trim()) : [];
    const hasTeacherWeeklyPlan = weeklyPlan.length > 0;
    const weeklyPlanBlock = hasTeacherWeeklyPlan ? `TEACHER'S EXACT PER-WEEK TOPIC ASSIGNMENTS (STRICTLY FOLLOW \u2014 DO NOT REDISTRIBUTE OR SWAP):
${Array.from({ length: weeksCount }, (_, i) => {
      const wk = i + 1;
      const assigned = weeklyPlan.find((w) => w.week === wk);
      if (!assigned) {
        return `- Week ${wk}: [Leave BLANK / "" \u2014 topic to be selected by teacher]`;
      }
      return assigned.isMilestone ? `- Week ${wk}: MILESTONE -> "${assigned.topic}" (set isMilestoneRow: true, milestoneLabel: "${assigned.topic}")` : `- Week ${wk}: "${assigned.topic}"${assigned.subTopic?.trim() ? ` \u2014 SUBTOPIC(S): "${assigned.subTopic.trim()}"` : ""}`;
    }).join("\n")}` : `NO per-week topics were pre-assigned by the teacher. DO NOT distribute all syllabus topics evenly across weeks. Only use selected topic(s): ${topic && !topic.toLowerCase().includes("teacher-selected") && !topic.toLowerCase().includes("full syllabus") ? `${topic}${subTopic ? ` (${subTopic})` : ""}` : 'leave unassigned teaching weeks blank ("") so the teacher can choose the exact topic per week'}.`;
    return `Generate a clean, practical Zambian SCHEME OF WORK in JSON with EXACTLY ${weeksCount} sequential rows (week 1 to ${weeksCount}) covering the 11 required columns:
1. Week (week)
2. Date (date \u2014 use these exact ranges: ${weekDates})
3. Topic (topic \u2014 preserve exact syllabus numbering from the Official Curriculum Context below)
4. Subtopic (subTopic)
5. Specific outcome or competency (specificOutcome AND mirror into specificCompetences)
6. Content (content \u2014 concise key knowledge/concepts)
7. Teaching and learning activities (learningActivities \u2014 2 to 3 concise learner-centred bullet strings)
8. Teaching and learning materials (tlMaterials)
9. Assessment methods (assessmentMethods)
10. References (references \u2014 include CDC syllabus code/reference + realistic Zambian textbook/module)
11. Remarks (remarks \u2014 leave empty string "" for teacher's post-lesson remarks)

School: ${profile.schoolName}, Province: ${profile.province}, District: ${profile.district}, Teacher: ${profile.teacherName}, TS Number: ${profile.tsNumber}.
Subject: ${subject}, Grade: ${grade}, Curriculum: ${framework}, Term: ${activeTerm}, Academic Year: ${profile.academicYear}.
Teaching Schedule: ${weeksCount} teaching weeks, ${lessonsPerWeek} lessons per week, ${availablePeriods} available teaching periods total.
Assessment Schedule: ${assessmentSchedule}.
${weeklyPlanBlock}
IMPORTANT: For any week marked [Leave BLANK / ""], set isMilestoneRow: false, milestoneLabel: "", topic: "", subTopic: "", specificOutcome: "", specificCompetences: "", content: "", learningActivities: [], tlMaterials: "", assessmentMethods: "", references: "", remarks: "" so the teacher chooses their own topic.
For milestone weeks, set isMilestoneRow: true, milestoneLabel to the milestone label, topic to that label, and remarks to "".
For assigned teaching weeks, set isMilestoneRow: false, milestoneLabel: "", fill the pedagogical columns concisely from the Official Curriculum Context below (never inventing official syllabus codes), plus fill expectedStandard and tlMethods briefly for backwards compatibility.
${officialContext}
${contextBlock} ${notesBlock}`;
  }
  const sourceDocBlock = payload.sourceDocumentContent ? `
--- UPSTREAM PLANNING DOCUMENT CONTEXT (AUTO-RETRIEVED) ---
${JSON.stringify(
    payload.sourceDocumentContent
  ).slice(0, 4500)}
--- END OF UPSTREAM DOCUMENT ---
` : "";
  if (type === "lesson_plan") {
    const totalPupils = profile.defaultBoys + profile.defaultGirls;
    const outcomeFocus = specificOutcome ? `Main Learning Outcome: ${specificOutcome}.` : "";
    return `Generate a SIMPLE, STRAIGHTFORWARD, ready-to-teach daily Zambian LESSON PLAN in JSON.
Keep every sentence short, clear, and direct so a teacher can scan and teach straight from the page. Avoid long academic paragraphs or jargon.
School: ${profile.schoolName}, Teacher: ${profile.teacherName}, Date: ${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}, Time: "08:00 hrs".
Grade: ${grade}, Subject: ${subject}, Framework: ${framework}, Duration: ${durationMinutes} Minutes, No. of Pupils: "${totalPupils} (${profile.defaultBoys} Boys, ${profile.defaultGirls} Girls)".
Topic: ${topic}. Sub-Topic: ${subTopic || topic}.
${outcomeFocus}
Required fields (keep concise and practical):
- learningOutcomes: 1 to 2 short bullet items aligned to the syllabus
- learningObjective: 1 clear sentence starting with "By the end of the lesson, learners will be able to..."
- lessonGoal: keep concise (1 short sentence matching the objective)
- rationale: 1 short sentence on why the topic matters in everyday life
- prerequisiteKnowledge: 1 short sentence on what learners already know
- references: short official syllabus reference
- textbookReferences: short Pupil's Book / Teacher's Guide line
- teachingAids: short comma-separated list of simple classroom aids
- steps: EXACTLY 4 clear stages \u2014 "Introduction", "Lesson Development", "Class Activity / Practice", and "Conclusion" \u2014 whose durationMinutes sum EXACTLY to ${durationMinutes} minutes. Use 1 to 2 short plain action sentences each for teacherActivity and learnersActivity, and a brief method label (e.g., "Discussion", "Demonstration", "Group Work", "Q & A").
- assessment: 1 short sentence describing how you check understanding in class
- conclusion: 1 short sentence summarizing the main takeaway
- reflection: leave as empty string "" for the teacher to fill in after the lesson
- inclusiveStrategies: [] (leave empty unless essential; keep simple \u2014 max 1 brief line)
- differentiatedActivities: [] (keep empty for simplicity)
- remedialSuggestions: [] (keep empty for simplicity)
- enrichmentActivities: [] (keep empty for simplicity)
- homeworkQuestions: 2 short, clear practice questions
- homeworkInstructions: 1 short sentence (e.g., "Answer in your exercise book.")
- homeworkDue: "Next lesson"
${sourceDocBlock}${officialContext}
${contextBlock} ${notesBlock}`;
  }
  if (type === "weekly_forecast") {
    return `Generate a detailed, editable Zambian WEEKLY FORECAST in JSON derived from the approved Scheme of Work / curriculum context below.
School: ${profile.schoolName}, Teacher: ${profile.teacherName}, TS No: ${profile.tsNumber}.
Subject: ${subject}, Grade/Class: ${grade}, Framework: ${framework}, Term: ${activeTerm}, Week: ${weekNumber}, Year: ${profile.academicYear}.
Provide realistic Monday\u2013Friday dates for weekBeginning and weekEnding.
Topic focus: ${topic}. Sub-Topic focus: ${subTopic || topic}.
Also populate top-level summary fields: content (key knowledge/concepts for the week), suggestedActivities[] (3-5 progressive learner activities), assessmentMethods (formative/competency checks for the week).
Provide 5 rows with day strictly as "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY".
For each teaching day, provide progressive subTopic, specificOutcomes (from the Scheme / Official Curriculum Context), teachingLearningMaterials[], references[], tlTechniquesStrategies[], and teachingAndLearningAids[]. Leave recordsOfWork and remarks as "" for teacher sign-off.
${sourceDocBlock}${officialContext}
${contextBlock} ${notesBlock}`;
  }
  if (type === "assessment") {
    const requestedTypes = Array.isArray(payload.questionTypes) && payload.questionTypes.length > 0 ? payload.questionTypes : ["mcq", "structured"];
    const requestedCount = clampInt(payload.questionCount, 3, 500, 12);
    const difficulty = payload.difficulty || "mixed";
    const wantsDiagrams2 = payload.includeDiagrams !== false;
    const secAMarks = Math.max(5, Math.round(totalMarks * 0.4));
    const secBMarks = Math.max(5, totalMarks - secAMarks);
    const secACount = Math.max(2, Math.floor(requestedCount * 0.5));
    const numSecB = Math.max(2, requestedCount - secACount);
    const diagramPrompt = wantsDiagrams2 ? `
- diagrams: Include 1 to 2 clean, printable, black-and-white textbook-style vector SVG diagrams relevant to ${topic} (${subTopic || topic}) in diagrams[]. Each svg MUST start with <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 220" width="460" height="220">, use a white background (#ffffff), dark ink strokes (#0f172a), crisp labels, and ONLY basic SVG tags (rect, circle, ellipse, line, polyline, polygon, path, text, defs, marker). Do NOT include scripts, styles, foreignObject, images, or external URLs.` : "";
    return `Generate a professional Zambian Assessment / Examination Paper with Marking Scheme and Outcome Alignment in JSON.
School: ${profile.schoolName}.
Exam Title: ${eczLevel} \u2014 ${subject} (${grade}).
Subject: ${subject}, Grade: ${grade}, Framework: ${framework}, Term: ${activeTerm}, Difficulty: ${difficulty.toUpperCase()}, Total Marks: ${totalMarks}, Duration: "${totalMarks >= 60 ? "1 hr 45 min" : "1 hr 30 min"}".
Topic Coverage: ${topic}${subTopic ? ` (${subTopic})` : ""}.
Requested Question Types: ${requestedTypes.join(", ")}.
Requested Total Question Items: ${requestedCount} (no 40-question cap \u2014 generate ALL ${requestedCount} items accurately; marks MUST sum to ${totalMarks}).
Instructions: 4 standard candidate instructions.
Structure:
- sectionAMarks: ${secAMarks}. Generate concise Multiple Choice questions (${Math.min(secACount, requestedCount)} items, numbered sequentially) with options A\u2013D, correctOption, explanation.
- sectionBMarks: ${secBMarks}. Generate ${Math.min(numSecB, requestedCount)} structured questions with prompt, answerGuide, explanation.
- flexibleItems: Generate EXACTLY ${requestedCount} items strictly covering the requested questionTypes (${requestedTypes.join(", ")}), difficulty (${difficulty}), and summing to ${totalMarks} marks. Each item MUST include: number, questionType (one of: mcq, true_false, fill_blank, short_answer, structured, practical, competency_based), marks, prompt, options (for mcq/true_false), linkedOutcome (exact official outcome/competency code & description this question assesses), answerGuide, and markingScheme.${diagramPrompt}
${sourceDocBlock}${officialContext}
${contextBlock} ${notesBlock}`;
  }
  const toolPrompts = {
    lesson_notes: `Generate comprehensive, print-ready, grade-appropriate LESSON NOTES grounded in the selected lesson plan and curriculum outcomes.
- title: "LEARNER LESSON NOTES \u2014 ${subject.toUpperCase()}"
- subtitle: "${grade} \xB7 ${topic}${subTopic ? ` \u2014 ${subTopic}` : ""}"
- summary: Clear plain-language introduction explaining the topic and learning goal for this grade level.
- sections: 6 structured sections:
  1. "Key Definitions & Vocabulary" (clear grade-level definitions)
  2. "Topic Explanation & Core Steps" (thorough, easy-to-follow breakdown)
  3. "Practical Zambian Examples & Worked Solutions" (real ZMW, local market, school garden, or district contexts)
  4. "Visual Illustration / Chalkboard Diagram" (clear ASCII/text diagram or step-by-step labeled table layout teachers can draw on the board)
  5. "Classroom Activities & Exercises" (pair/group activity + practice exercises)
  6. "Answers & Quick Marking Guide" (complete answers for all exercises above)
- tableColumns: ["Key Term / Concept", "Clear Explanation", "Zambian Classroom Example"]
- tableRows: 5 to 6 concise reference rows.
${sourceDocBlock}`,
    activity_sheet: `Generate a print-ready LEARNER ACTIVITY SHEET (worksheet & marking guide).
- title: "LEARNER ACTIVITY SHEET \u2014 ${subject.toUpperCase()}"
- subtitle: "${grade} \xB7 ${topic}${subTopic ? ` \u2014 ${subTopic}` : ""}"
- summary: Instructions for individual or pair/group work.
- sections: 4 sections ("Part A: Warm-Up Recall Tasks", "Part B: Guided Practice Exercises", "Part C: Real-Life Application Challenge (Zambian Context)", "Teacher's Quick Marking Guide").
- tableColumns: ["Task No.", "Activity Prompt / Exercise", "Expected Learner Response", "Marks"]
- tableRows: 5 to 6 structured tasks.`,
    content_map: `Generate a Zambian CDC CURRICULUM CONTENT MAP.
- title: "TOPIC CONTENT MAP \u2014 ${subject.toUpperCase()}"
- subtitle: "${grade} \xB7 ${topic}${subTopic ? ` \u2014 ${subTopic}` : ""}"
- summary: Scope and conceptual depth aligned with the official curriculum context.
- sections: 4 sections ("Core Concepts & Knowledge", "Prerequisite Skills Needed", "Common Learner Misconceptions", "Cross-Cutting Issues & Values").
- tableColumns: ["Sub-Topic", "Key Concepts", "Vocabulary", "Suggested Teaching Aid", "Assessment Check"]
- tableRows: 4 to 5 rows.`,
    analysis_grid: `Generate an official 10-COLUMN SYLLABUS ANALYSIS GRID.
- title: "TEN-COLUMN SYLLABUS ANALYSIS GRID \u2014 ${subject.toUpperCase()}"
- subtitle: "${grade} \xB7 ${topic}"
- summary: Breakdown across all ten pedagogical columns.
- sections: 2 brief sections ("Unit Competence Focus", "Recommended Local Resources & References").
- tableColumns (EXACTLY 10): ["Unit / Code", "Topic", "Sub-Topic", "Specific Outcomes", "Knowledge", "Skills", "Values", "T/L Methods", "Assessment", "References"]
- tableRows: 4 to 5 complete rows of exactly 10 cells each.`,
    sba: `Generate an ECZ SCHOOL BASED ASSESSMENT (SBA) TASK & SCORE SHEET.
- title: "SCHOOL BASED ASSESSMENT (SBA) SCORE SHEET \u2014 ${subject.toUpperCase()}"
- subtitle: "${grade} \xB7 ${topic}${subTopic ? ` \u2014 ${subTopic}` : ""}"
- summary: Practical/project competence task instructions.
- sections: 3 sections ("SBA Task Brief for Learners", "Materials & Preparation", "Teacher Moderation & Evidence Notes").
- tableColumns: ["Task / Criterion", "Specific Competence Assessed", "Observables / Rubric", "Max Score", "Score Achieved / Remarks"]
- tableRows: 5 to 6 rows summing to ${totalMarks} marks.`,
    records_of_work: `Generate a RECORDS OF WORK LOGBOOK template for HOD & Head Teacher inspection.
- title: "RECORDS OF WORK \u2014 ${subject.toUpperCase()}"
- subtitle: "${grade} \xB7 ${activeTerm} ${profile.academicYear} \xB7 ${topic}"
- summary: Record of actual work covered vs planned syllabus targets.
- sections: 2 sections ("Term Coverage Summary", "Remedial & Catch-Up Plan").
- tableColumns: ["Week / Dates", "Topic & Sub-Topic Covered", "Work Actually Taught", "Learner Challenges / Gaps", "Remedial Action Taken", "Teacher / HOD Sign"]
- tableRows: 5 weekly log rows.`,
    teaching_resources: `Generate a practical TEACHING AND LEARNING RESOURCES PACK for Zambian classrooms.
- title: "TEACHING & LEARNING RESOURCES \u2014 ${subject.toUpperCase()}"
- subtitle: "${grade} \xB7 ${topic}${subTopic ? ` \u2014 ${subTopic}` : ""}"
- summary: Ready-to-prepare visual aids, chalkboard layouts, improvised local materials, and learner manipulation kits grounded strictly in the curriculum context.
- sections: 4 sections ("Chalkboard & Chart Layouts", "Low-Cost Local / Improvised Aids", "Learner Manipulatives & Realia", "Display & Safety Notes").
- tableColumns: ["Resource / Aid", "Purpose & Outcome Linked", "Local Materials Needed", "How to Prepare", "How Learners Use It"]
- tableRows: 5 to 6 concrete resource rows.`
  };
  const wantsDiagrams = payload.includeDiagrams !== false && type === "lesson_notes";
  const diagramInstruction = wantsDiagrams ? `
- diagrams: Include 1 to 2 clean, printable, black-and-white textbook-style vector SVG diagrams matching ${topic} (${subTopic || topic}). Each svg MUST start with <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 220" width="460" height="220">, use white background (#ffffff), dark ink strokes (#0f172a), crisp labels, and ONLY basic SVG tags (rect, circle, ellipse, line, polyline, polygon, path, text, defs, marker). Do NOT include scripts, styles, foreignObject, images, or external URLs.` : "";
  return `${toolPrompts[type] ?? toolPrompts.lesson_notes}
School: ${profile.schoolName}, Teacher: ${profile.teacherName}, Subject: ${subject}, Grade: ${grade}, Framework: ${framework}, Term: ${activeTerm}, Year: ${profile.academicYear}.
Topic: ${topic}. Sub-Topic: ${subTopic || topic}. ${specificOutcome ? `Focus Outcome: ${specificOutcome}.` : ""}${diagramInstruction}
${officialContext}
${contextBlock} ${notesBlock}
Ensure every row in tableRows has the exact same length as tableColumns.`;
}
function classifyGeminiHttpError(err) {
  const raw = err instanceof Error ? err.message : "Failed to generate curriculum document.";
  const low = raw.toLowerCase();
  if (low.includes("503") || low.includes("unavailable") || low.includes("overloaded")) {
    return {
      status: 503,
      error: "The AI service is temporarily busy (HTTP 503). Please wait a few seconds and retry, or click Build from Syllabus (No API) to create this document right away.",
      code: "AI_UNAVAILABLE_503",
      retryable: true
    };
  }
  if (low.includes("429") || low.includes("resource_exhausted") || low.includes("quota")) {
    return {
      status: 429,
      error: "AI rate limit reached (HTTP 429). Wait briefly and try again, or click Build from Syllabus (No API) to finish immediately with no API call.",
      code: "AI_RATE_LIMIT",
      retryable: true
    };
  }
  if (low.includes("403") || low.includes("permission_denied")) {
    return {
      status: 403,
      error: "Your GEMINI_API_KEY does not have permission for this model. Verify it in server environment settings (GEMINI_API_KEY), or use Build from Syllabus (No API).",
      code: "AI_PERMISSION_DENIED"
    };
  }
  if (low.includes("api_key_invalid") || low.includes("invalid api key") || low.includes("api key not valid") || /\b401\b/.test(raw)) {
    return {
      status: 400,
      error: "The configured GEMINI_API_KEY is invalid. Update it in server environment settings (GEMINI_API_KEY), or click Build from Syllabus (No API).",
      code: "AI_KEY_INVALID"
    };
  }
  if (low.includes("timeout") || low.includes("etimedout") || low.includes("econnreset") || err instanceof Error && err.name === "AbortError") {
    return {
      status: 504,
      error: "The AI service took too long to respond. Try fewer weeks/topics or click Build from Syllabus (No API) to finish instantly.",
      code: "AI_TIMEOUT",
      retryable: true
    };
  }
  if (err instanceof SyntaxError || low.includes("unexpected token") || low.includes("json")) {
    return {
      status: 502,
      error: "The AI returned an incomplete or unreadable response. Please retry once, or click Build from Syllabus (No API).",
      code: "AI_INVALID_JSON",
      retryable: true
    };
  }
  return {
    status: 500,
    error: `${raw} You can retry or click Build from Syllabus (No API).`,
    code: "AI_ERROR"
  };
}
function handleGeminiError(res, err) {
  console.error("Gemini API error:", err);
  const classified = classifyGeminiHttpError(err);
  res.status(classified.status).json({
    error: classified.error,
    code: classified.code,
    ...classified.retryable ? { retryable: true } : {}
  });
}
async function requireAuth(req, res, next) {
  const caller = await verifyAppCaller(req);
  if (!caller) {
    const legacyAdmin = validateAdminToken(req.headers.authorization);
    if (legacyAdmin) {
      req.caller = {
        uid: "admin-passcode-session",
        email: INITIAL_ADMIN_EMAIL,
        emailVerified: true,
        isAdmin: true
      };
      next();
      return;
    }
    res.status(401).json({
      error: "Authentication required. Please sign in to continue."
    });
    return;
  }
  req.caller = caller;
  next();
}
async function requireAdmin2(req, res, next) {
  const session = validateAdminToken(req.headers.authorization);
  if (session) {
    next();
    return;
  }
  const { token, viaCookie } = extractSessionToken(req);
  if (token) {
    if (!verifyCsrfIfCookie(req, viaCookie)) {
      res.status(403).json({
        error: "Security check blocked this request (missing header or mismatched origin). Refresh the page and try again."
      });
      return;
    }
    const user = await appDb.validateSession(token);
    if (user) {
      if (user.role === "admin") {
        next();
        return;
      }
      res.status(403).json({
        error: "Administrator access required. Your current account is signed in as a Teacher."
      });
      return;
    }
  }
  res.status(401).json({
    error: "Administrator authentication required. Please sign in with an authorised admin account."
  });
}
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    const limit = req.path === "/api/admin/curriculum/import" ? "25mb" : "2mb";
    express.json({
      limit,
      verify: (r, _res, buf) => {
        r.rawBody = buf.toString("utf8");
      }
    })(req, res, next);
  });
  const resolveFrontendDir = () => {
    const candidates = [
      path6.resolve(__dirname, "web"),
      path6.resolve(__dirname, "dist"),
      path6.resolve(__dirname, "cpanel-deploy", "web"),
      path6.resolve(__dirname, "cpanel-deploy", "dist")
    ];
    return candidates.find(
      (candidate) => fs5.existsSync(path6.join(candidate, "index.html"))
    );
  };
  app.get("/api/health", (_req, res) => {
    const aiConfigured = Boolean(getAiClient());
    const distFound = Boolean(resolveFrontendDir());
    const dbError = appDb.getInitError();
    const dbErrorCode = appDb.getInitErrorCode();
    res.json({
      ok: true,
      app: "Luta Plan",
      model: MODEL_NAME,
      aiConfigured,
      distFound,
      dbMode: appDb.getMode(),
      dbReady: appDb.isReady(),
      ...dbError ? {
        dbNotice: "MySQL unavailable, using local JSON fallback.",
        ...dbErrorCode ? { dbErrorCode } : {}
      } : {},
      curriculumStats: curriculumDb.getStats()
    });
  });
  await appDb.init();
  if (appDb.getMode() === "mysql") {
    try {
      const snapshot = await appDb.loadSyllabusDbSnapshot();
      if (snapshot && snapshot.dataJson) {
        if (curriculumDb.hydrateFromSnapshot(snapshot.dataJson)) {
          console.log(`Restored live syllabus DB from MySQL snapshot (v${snapshot.version}).`);
        }
      } else {
        await appDb.saveSyllabusDbSnapshot(
          curriculumDb.getVersion(),
          curriculumDb.getSerializedSnapshot()
        );
        console.log("Seeded MySQL syllabus_db_snapshots from initial syllabus database.");
      }
    } catch (err) {
      console.error("Failed to sync syllabus DB snapshot from MySQL:", err);
    }
    let snapshotSyncChain = Promise.resolve();
    curriculumDb.setPersistenceHook((version, json) => {
      snapshotSyncChain = snapshotSyncChain.then(() => appDb.saveSyllabusDbSnapshot(version, json)).catch((err) => {
        console.error("Failed to mirror syllabus DB snapshot to MySQL:", err);
      });
    });
  }
  registerAppRoutes(app);
  const sendCurriculumJson = (req, res, payload, scopeKey) => {
    const versionToken = curriculumDb.getCacheToken();
    const etag = `W/"cur-${Buffer.from(`${versionToken}:${scopeKey}`).toString("base64url").slice(0, 28)}"`;
    res.setHeader("ETag", etag);
    res.setHeader("X-Curriculum-Version", String(curriculumDb.getVersion()));
    res.setHeader("Cache-Control", "private, max-age=15, stale-while-revalidate=60");
    const inm = req.headers["if-none-match"];
    if (typeof inm === "string" && inm.split(",").some((tag) => tag.trim() === etag)) {
      res.status(304).end();
      return;
    }
    res.json(payload);
  };
  app.get("/api/curriculum/stats", (req, res) => {
    sendCurriculumJson(req, res, curriculumDb.getStats(), "stats");
  });
  app.get("/api/curriculum/browse", (req, res) => {
    const fwParam = clampStr(req.query.framework, 10, "");
    const framework = ALLOWED_FRAMEWORKS.includes(fwParam) ? fwParam : void 0;
    const grade = clampStr(req.query.grade, 80, "") || void 0;
    const subject = clampStr(req.query.subject, 100, "") || void 0;
    const q = clampStr(req.query.q, 120, "") || void 0;
    const items = curriculumDb.listRecords({
      status: "published",
      framework,
      grade,
      subject,
      q
    }).filter((r) => r.isActive !== false);
    sendCurriculumJson(
      req,
      res,
      { items, total: items.length },
      `browse:${framework || ""}:${grade || ""}:${subject || ""}:${q || ""}`
    );
  });
  app.get("/api/curriculum/frameworks", (req, res) => {
    sendCurriculumJson(req, res, { items: curriculumDb.getFrameworks() }, "frameworks");
  });
  app.get("/api/curriculum/grades", (req, res) => {
    const fw = req.query.framework;
    const validFw = fw && ALLOWED_FRAMEWORKS.includes(fw) ? fw : void 0;
    sendCurriculumJson(req, res, { items: curriculumDb.getGrades(validFw) }, `grades:${validFw || ""}`);
  });
  app.get("/api/curriculum/subjects", (req, res) => {
    const fw = req.query.framework;
    const validFw = fw && ALLOWED_FRAMEWORKS.includes(fw) ? fw : void 0;
    const grade = clampStr(req.query.grade, 80, "");
    sendCurriculumJson(
      req,
      res,
      { items: curriculumDb.getSubjects(validFw, grade || void 0) },
      `subjects:${validFw || ""}:${grade}`
    );
  });
  app.get("/api/curriculum/topics", (req, res) => {
    const fw = req.query.framework;
    const validFw = fw && ALLOWED_FRAMEWORKS.includes(fw) ? fw : void 0;
    const grade = clampStr(req.query.grade, 80, "");
    const subject = clampStr(req.query.subject, 100, "");
    const q = clampStr(req.query.q, 120, "");
    const includeFallback = req.query.includeFallback === "1";
    const compact = req.query.compact === "1";
    if (!grade || !subject) {
      res.json({ items: [] });
      return;
    }
    const rawItems = curriculumDb.getTopics({
      framework: validFw,
      grade,
      subject,
      q,
      includeFallbackLevel: includeFallback
    });
    const items = compact ? rawItems.map((t) => ({
      id: t.id,
      framework: t.framework,
      educationLevel: t.educationLevel,
      grade: t.grade,
      subject: t.subject,
      term: t.term,
      topicCode: t.topicCode,
      topic: t.topic,
      competences: t.competences,
      matchScope: t.matchScope,
      subtopicCount: t.subtopics.length,
      // Keep lightweight subtopic stubs for Scheme of Work weekly pickers without nested outcomes
      subtopics: t.subtopics.map((s) => ({
        id: s.id,
        code: s.code,
        title: s.title,
        outcomes: []
      }))
    })) : rawItems;
    const diagnostics = curriculumDb.getSelectionDiagnostics({
      framework: validFw,
      grade,
      subject
    });
    sendCurriculumJson(
      req,
      res,
      { items, total: items.length, diagnostics },
      `topics:${validFw || ""}:${grade}:${subject}:${q}:${includeFallback ? 1 : 0}:${compact ? 1 : 0}`
    );
  });
  app.get("/api/curriculum/subtopics", (req, res) => {
    const rawIds = clampStr(req.query.topicIds, 12e3, "");
    const topicIds = rawIds ? rawIds.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const q = clampStr(req.query.q, 120, "");
    const fwRaw = clampStr(req.query.framework, 16, "");
    const framework = ALLOWED_FRAMEWORKS.includes(fwRaw) ? fwRaw : void 0;
    if (topicIds.length === 0) {
      res.json({ items: [] });
      return;
    }
    sendCurriculumJson(
      req,
      res,
      { items: curriculumDb.getSubtopics({ topicIds, q, framework }) },
      `sub:${framework || ""}:${topicIds.length}:${rawIds.slice(0, 80)}:${q}`
    );
  });
  app.get("/api/curriculum/outcomes", (req, res) => {
    const rawTopicIds = clampStr(req.query.topicIds, 12e3, "");
    const rawSubIds = clampStr(req.query.subtopicIds, 16e3, "");
    const topicIds = rawTopicIds ? rawTopicIds.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const subtopicIds = rawSubIds ? rawSubIds.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const q = clampStr(req.query.q, 120, "");
    const fwRaw = clampStr(req.query.framework, 16, "");
    const framework = ALLOWED_FRAMEWORKS.includes(fwRaw) ? fwRaw : void 0;
    if (topicIds.length === 0 && subtopicIds.length === 0) {
      res.json({ items: [] });
      return;
    }
    sendCurriculumJson(
      req,
      res,
      { items: curriculumDb.getOutcomes({ topicIds, subtopicIds, q, framework }) },
      `out:${framework || ""}:${topicIds.length}:${subtopicIds.length}:${rawTopicIds.slice(0, 60)}:${q}`
    );
  });
  app.get("/api/curriculum/context", (req, res) => {
    const fw = req.query.framework || "CBC";
    const validFw = ALLOWED_FRAMEWORKS.includes(fw) ? fw : "CBC";
    const grade = clampStr(req.query.grade, 80, "");
    const subject = clampStr(req.query.subject, 100, "");
    const topicIds = clampStr(req.query.topicIds, 12e3, "").split(",").map((s) => s.trim()).filter(Boolean);
    const subtopicIds = clampStr(req.query.subtopicIds, 16e3, "").split(",").map((s) => s.trim()).filter(Boolean);
    const outcomeIds = clampStr(req.query.outcomeIds, 2e4, "").split(",").map((s) => s.trim()).filter(Boolean);
    res.json({
      context: curriculumDb.getCurriculumContext({
        framework: validFw,
        grade,
        subject,
        topicIds: topicIds.length ? topicIds : void 0,
        subtopicIds: subtopicIds.length ? subtopicIds : void 0,
        outcomeIds: outcomeIds.length ? outcomeIds : void 0
      })
    });
  });
  app.get("/api/admin/auth/status", async (req, res) => {
    const status = getAdminAuthStatus();
    const session = validateAdminToken(req.headers.authorization);
    const caller = await verifyAppCaller(req);
    res.json({
      ...status,
      authenticated: Boolean(session || caller?.isAdmin),
      firebaseAdmin: Boolean(caller?.isAdmin)
    });
  });
  app.post("/api/admin/auth/claim", (req, res) => {
    try {
      const passcode = clampStr(req.body?.passcode, 128, "");
      const session = claimAdminPasscode(passcode);
      res.status(201).json({ token: session.token, role: "admin" });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Unable to initialize admin passcode."
      });
    }
  });
  app.post("/api/admin/auth/login", (req, res) => {
    const passcode = clampStr(req.body?.passcode, 128, "");
    const session = verifyAdminLogin(passcode);
    if (!session) {
      res.status(401).json({ error: "Invalid administrator passcode." });
      return;
    }
    res.json({ token: session.token, role: "admin" });
  });
  app.post("/api/admin/auth/logout", (req, res) => {
    revokeAdminToken(req.headers.authorization);
    res.json({ ok: true });
  });
  app.get("/api/admin/curriculum/documents", requireAdmin2, (_req, res) => {
    res.json({
      documents: curriculumDb.listDocuments(),
      stats: curriculumDb.getStats()
    });
  });
  app.get("/api/admin/curriculum/records", requireAdmin2, (req, res) => {
    const statusParam = clampStr(req.query.status, 20, "all");
    const fwParam = clampStr(req.query.framework, 10, "");
    const framework = ALLOWED_FRAMEWORKS.includes(fwParam) ? fwParam : void 0;
    const grade = clampStr(req.query.grade, 80, "") || void 0;
    const subject = clampStr(req.query.subject, 100, "") || void 0;
    const sourceDocumentId = clampStr(req.query.sourceDocumentId, 100, "") || void 0;
    const q = clampStr(req.query.q, 120, "") || void 0;
    res.json({
      records: curriculumDb.listRecords({
        status: statusParam,
        framework,
        grade,
        subject,
        sourceDocumentId,
        q
      })
    });
  });
  app.post(
    "/api/admin/curriculum/upload",
    requireAdmin2,
    (req, res, next) => {
      upload.single("file")(req, res, (err) => {
        if (err) {
          const isMulterSize = err instanceof Error && "code" in err && err.code === "LIMIT_FILE_SIZE";
          res.status(isMulterSize ? 413 : 400).json({
            error: isMulterSize ? "This file exceeds the 20 MB upload limit. Please compress or split the PDF and try again." : err instanceof Error ? err.message : "File upload validation failed."
          });
          return;
        }
        next();
      });
    },
    async (req, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: "Please select a PDF, DOCX, or XLSX file to upload." });
        return;
      }
      const ext = path6.extname(file.originalname || "").toLowerCase();
      if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
        res.status(400).json({
          error: `Unsupported file type (${ext || "unknown"}). Please upload a PDF, DOCX, or XLSX syllabus file.`,
          code: "UNSUPPORTED_UPLOAD_TYPE"
        });
        return;
      }
      const safeOriginal = path6.basename(file.originalname).replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 140);
      const storedFilename = `${crypto6.randomUUID()}${ext}`;
      const resolvedTarget = path6.resolve(UPLOAD_DIR, storedFilename);
      const resolvedBase = path6.resolve(UPLOAD_DIR) + path6.sep;
      if (!resolvedTarget.startsWith(resolvedBase)) {
        res.status(400).json({ error: "Invalid upload destination path." });
        return;
      }
      let docSaved = false;
      try {
        fs5.mkdirSync(UPLOAD_DIR, { recursive: true });
        fs5.writeFileSync(resolvedTarget, file.buffer);
        const fwRaw = clampStr(req.body?.frameworkHint, 10, "");
        const frameworkHint = ALLOWED_FRAMEWORKS.includes(fwRaw) ? fwRaw : void 0;
        const gradeHint = clampStr(req.body?.gradeHint, 80, "") || void 0;
        const subjectHint = clampStr(req.body?.subjectHint, 100, "") || void 0;
        const docId = `doc-${crypto6.randomBytes(6).toString("hex")}`;
        const ai = getAiClient();
        const extraction = await extractCurriculumFromUpload({
          buffer: file.buffer,
          originalFilename: safeOriginal,
          mimeType: file.mimetype,
          frameworkHint,
          gradeHint,
          subjectHint,
          extractAllGrades: !gradeHint,
          ai,
          modelName: MODEL_NAME,
          withRetry
        });
        const { records: createdDrafts, duplicateCount } = extraction.records.length > 0 ? curriculumDb.addDraftRecords(extraction.records, docId) : { records: [], duplicateCount: 0 };
        const publishImmediately = String(req.body?.publishImmediately ?? "").toLowerCase() === "true" || req.body?.publishImmediately === "1";
        let publishedImmediatelyCount = 0;
        if (publishImmediately && createdDrafts.length > 0) {
          for (const draft of createdDrafts) {
            if (draft.grade !== "Needs Grade Review" && !draft.duplicateOfId) {
              const approved = curriculumDb.approveRecord(draft.id);
              if (approved) {
                draft.status = "published";
                publishedImmediatelyCount++;
              }
            }
          }
        }
        const allPublished = createdDrafts.length > 0 && publishedImmediatelyCount === createdDrafts.length;
        const docMeta = {
          id: docId,
          originalFilename: safeOriginal,
          storedFilename,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          frameworkHint,
          gradeHint,
          subjectHint,
          extractionMethod: extraction.extractionMethod,
          extractionStatus: extraction.extractionStatus,
          extractionNotes: extraction.extractionNotes,
          extractedCount: createdDrafts.length,
          duplicateCount,
          status: allPublished ? "published" : "pending_review",
          uploadedAt: (/* @__PURE__ */ new Date()).toISOString(),
          uploadedBy: "admin"
        };
        curriculumDb.addDocument(docMeta);
        docSaved = true;
        res.status(201).json({
          document: docMeta,
          drafts: createdDrafts,
          duplicateCount,
          publishedImmediatelyCount,
          detectedGrades: extraction.detectedGrades ?? [],
          gradeUncertainCount: extraction.gradeUncertainCount ?? 0,
          stats: curriculumDb.getStats()
        });
      } catch (err) {
        if (!docSaved) {
          try {
            if (fs5.existsSync(resolvedTarget)) {
              fs5.unlinkSync(resolvedTarget);
            }
          } catch {
          }
        }
        console.error("Curriculum upload failed:", err);
        const rawErr = err instanceof Error ? err.message : "";
        res.status(500).json({
          error: /exceljs/i.test(rawErr) ? "Excel (.xlsx) reading support is not installed on this server. Save your syllabus as CSV/JSON, install exceljs@4.4.0 on the host, or use Paste Topics." : rawErr ? `Failed to process syllabus file: ${rawErr}. Please check the file is not password-protected or corrupted, or use Paste Topics.` : "Failed to process uploaded syllabus document. Please try again or use Paste Topics.",
          code: "UPLOAD_FAILED"
        });
      }
    }
  );
  app.post("/api/admin/curriculum/records", requireAdmin2, (req, res) => {
    const body = req.body;
    const fw = body.framework && ALLOWED_FRAMEWORKS.includes(body.framework) ? body.framework : "CBC";
    const grade = clampStr(body.grade, 80, "");
    const subject = clampStr(body.subject, 100, "");
    const topic = clampStr(body.topic, 180, "");
    if (!grade || !subject || !topic) {
      res.status(400).json({ error: "Grade, subject, and topic are required." });
      return;
    }
    const topicCode = clampStr(body.topicCode, 40, "");
    const sourceReference = clampStr(
      body.sourceReference,
      200,
      `Admin Entry \u2014 ${fw} ${grade} ${subject}`
    );
    const { records, duplicateCount } = curriculumDb.addDraftRecords(
      [
        {
          framework: fw,
          grade,
          subject,
          term: body.term && ALLOWED_TERMS.includes(body.term) ? body.term : void 0,
          topicCode,
          topic,
          subtopics: Array.isArray(body.subtopics) ? body.subtopics.map((s) => ({
            code: clampStr(s.code, 40, ""),
            title: clampStr(s.title, 180, topic),
            outcomes: Array.isArray(s.outcomes) ? s.outcomes.filter((o) => clampStr(o.description, 400, "").length > 0).map((o) => ({
              code: clampStr(o.code, 40, ""),
              description: clampStr(o.description, 400, ""),
              contentAreas: Array.isArray(o.contentAreas) ? o.contentAreas.map((c) => clampStr(c, 200)) : [],
              skillsValues: Array.isArray(o.skillsValues) ? o.skillsValues.map((c) => clampStr(c, 120)) : [],
              suggestedActivities: Array.isArray(o.suggestedActivities) ? o.suggestedActivities.map((c) => clampStr(c, 240)) : [],
              assessmentGuidelines: Array.isArray(o.assessmentGuidelines) ? o.assessmentGuidelines.map((c) => clampStr(c, 240)) : []
            })) : []
          })) : [],
          competences: Array.isArray(body.competences) ? body.competences.map((c) => clampStr(c, 100)) : [],
          values: Array.isArray(body.values) ? body.values.map((c) => clampStr(c, 100)) : [],
          recommendedAids: Array.isArray(body.recommendedAids) ? body.recommendedAids.map((c) => clampStr(c, 120)) : [],
          sourceReference
        }
      ],
      "manual-admin-entry"
    );
    const created = records[0];
    if (body.publishImmediately && created && !created.duplicateOfId) {
      curriculumDb.approveRecord(created.id);
      created.status = "published";
    }
    res.status(201).json({
      record: created,
      duplicateCount,
      stats: curriculumDb.getStats()
    });
  });
  app.patch("/api/admin/curriculum/records/:id", requireAdmin2, (req, res) => {
    const id = clampStr(req.params.id, 100, "");
    const body = req.body;
    const updated = curriculumDb.updateRecord(id, {
      framework: typeof body.framework === "string" && ALLOWED_FRAMEWORKS.includes(body.framework) ? body.framework : void 0,
      grade: typeof body.grade === "string" ? clampStr(body.grade, 80) : void 0,
      subject: typeof body.subject === "string" ? clampStr(body.subject, 100) : void 0,
      topicCode: typeof body.topicCode === "string" ? clampStr(body.topicCode, 40) : void 0,
      topic: typeof body.topic === "string" ? clampStr(body.topic, 180) : void 0,
      sourceReference: typeof body.sourceReference === "string" ? clampStr(body.sourceReference, 200) : void 0,
      subtopics: Array.isArray(body.subtopics) ? body.subtopics.slice(0, 60).map((raw) => {
        const s = raw && typeof raw === "object" ? raw : {};
        const rawOutcomes = Array.isArray(s.outcomes) ? s.outcomes : [];
        return {
          id: typeof s.id === "string" && s.id.trim() ? clampStr(s.id, 100) : `sub-${crypto6.randomBytes(4).toString("hex")}`,
          code: clampStr(s.code, 40, ""),
          title: clampStr(s.title, 220, ""),
          outcomes: rawOutcomes.slice(0, 40).map((rawO) => {
            const o = rawO && typeof rawO === "object" ? rawO : {};
            return {
              id: typeof o.id === "string" && o.id.trim() ? clampStr(o.id, 120) : `out-${crypto6.randomBytes(4).toString("hex")}`,
              code: clampStr(o.code, 40, ""),
              description: clampStr(o.description, 500, ""),
              contentAreas: Array.isArray(o.contentAreas) ? o.contentAreas.slice(0, 20).map((c) => clampStr(c, 200)) : [],
              skillsValues: Array.isArray(o.skillsValues) ? o.skillsValues.slice(0, 20).map((c) => clampStr(c, 120)) : [],
              suggestedActivities: Array.isArray(o.suggestedActivities) ? o.suggestedActivities.slice(0, 20).map((c) => clampStr(c, 240)) : [],
              assessmentGuidelines: Array.isArray(o.assessmentGuidelines) ? o.assessmentGuidelines.slice(0, 20).map((c) => clampStr(c, 240)) : []
            };
          }).filter((o) => o.description.length > 0)
        };
      }) : void 0,
      competences: Array.isArray(body.competences) ? body.competences.map((c) => clampStr(c, 100)) : void 0,
      values: Array.isArray(body.values) ? body.values.map((c) => clampStr(c, 100)) : void 0,
      recommendedAids: Array.isArray(body.recommendedAids) ? body.recommendedAids.map((c) => clampStr(c, 120)) : void 0
    });
    if (!updated) {
      res.status(404).json({ error: "Curriculum record not found." });
      return;
    }
    res.json({ record: updated, stats: curriculumDb.getStats() });
  });
  app.post("/api/admin/curriculum/records/:id/approve", requireAdmin2, (req, res) => {
    const id = clampStr(req.params.id, 100, "");
    const approved = curriculumDb.approveRecord(id);
    if (!approved) {
      res.status(404).json({ error: "Curriculum record not found." });
      return;
    }
    res.json({ record: approved, stats: curriculumDb.getStats() });
  });
  app.post("/api/admin/curriculum/documents/:id/publish", requireAdmin2, (req, res) => {
    const id = clampStr(req.params.id, 100, "");
    const includeDuplicates = Boolean(req.body?.includeDuplicates);
    const result = curriculumDb.bulkPublishDocument(id, includeDuplicates);
    res.json({ ...result, stats: curriculumDb.getStats() });
  });
  app.delete("/api/admin/curriculum/documents/:id", requireAdmin2, (req, res) => {
    const id = clampStr(req.params.id, 120, "");
    const result = curriculumDb.deleteDocument(id);
    if (!result) {
      res.status(404).json({ error: "Source document not found." });
      return;
    }
    if (result.storedFilename) {
      try {
        const resolvedBase = path6.resolve(UPLOAD_DIR) + path6.sep;
        const resolvedTarget = path6.resolve(UPLOAD_DIR, path6.basename(result.storedFilename));
        if (resolvedTarget.startsWith(resolvedBase) && fs5.existsSync(resolvedTarget)) {
          fs5.unlinkSync(resolvedTarget);
        }
      } catch (err) {
        console.warn("Could not unlink deleted curriculum upload file:", err);
      }
    }
    res.json({
      ok: true,
      removedRecordsCount: result.removedRecordsCount,
      stats: curriculumDb.getStats()
    });
  });
  app.delete("/api/admin/curriculum/records/:id", requireAdmin2, (req, res) => {
    const id = clampStr(req.params.id, 100, "");
    const removed = curriculumDb.deleteRecord(id);
    if (!removed) {
      res.status(404).json({ error: "Curriculum record not found." });
      return;
    }
    res.json({ ok: true, stats: curriculumDb.getStats() });
  });
  app.post("/api/admin/curriculum/records/:id/toggle-active", requireAdmin2, (req, res) => {
    const id = clampStr(req.params.id, 100, "");
    const isActive = Boolean(req.body?.isActive);
    const updated = curriculumDb.toggleRecordActive(id, isActive);
    if (!updated) {
      res.status(404).json({ error: "Curriculum record not found." });
      return;
    }
    res.json({ record: updated, stats: curriculumDb.getStats() });
  });
  app.post("/api/admin/curriculum/records/:id/subtopics", requireAdmin2, (req, res) => {
    const id = clampStr(req.params.id, 100, "");
    const title = clampStr(req.body?.title, 220, "");
    if (!title) {
      res.status(400).json({ error: "Subtopic title is required." });
      return;
    }
    const updated = curriculumDb.addSubtopic(id, {
      code: typeof req.body?.code === "string" ? clampStr(req.body.code, 40) : void 0,
      title,
      outcomeDescription: typeof req.body?.outcomeDescription === "string" ? clampStr(req.body.outcomeDescription, 400) : void 0,
      contentAreas: Array.isArray(req.body?.contentAreas) ? req.body.contentAreas.map((s) => clampStr(s, 200)).filter(Boolean) : void 0,
      skillsValues: Array.isArray(req.body?.skillsValues) ? req.body.skillsValues.map((s) => clampStr(s, 100)).filter(Boolean) : void 0,
      suggestedActivities: Array.isArray(req.body?.suggestedActivities) ? req.body.suggestedActivities.map((s) => clampStr(s, 250)).filter(Boolean) : void 0,
      assessmentGuidelines: Array.isArray(req.body?.assessmentGuidelines) ? req.body.assessmentGuidelines.map((s) => clampStr(s, 250)).filter(Boolean) : void 0
    });
    if (!updated) {
      res.status(404).json({ error: "Curriculum record not found." });
      return;
    }
    res.status(201).json({ record: updated, stats: curriculumDb.getStats() });
  });
  app.get("/api/admin/curriculum/history", requireAdmin2, (req, res) => {
    const limit = clampInt(req.query.limit, 10, 300, 100);
    res.json({ items: curriculumDb.getHistory(limit) });
  });
  app.get("/api/admin/curriculum/completeness", requireAdmin2, (_req, res) => {
    res.json({ items: curriculumDb.getCompletenessReport() });
  });
  app.get("/api/admin/curriculum/versions", requireAdmin2, (_req, res) => {
    res.json(curriculumDb.getVersionSummary());
  });
  app.post(
    "/api/admin/curriculum/records/bulk-assign-publish",
    requireAdmin2,
    (req, res) => {
      const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const ids = rawIds.filter((x) => typeof x === "string").map((x) => clampStr(x, 120, "")).filter(Boolean).slice(0, 500);
      const grade = clampStr(req.body?.grade, 80, "");
      const fwRaw = clampStr(req.body?.framework, 10, "");
      const framework = ALLOWED_FRAMEWORKS.includes(fwRaw) ? fwRaw : void 0;
      if (ids.length === 0) {
        res.status(400).json({ error: "Select at least one draft record." });
        return;
      }
      if (!grade || grade === "Needs Grade Review") {
        res.status(400).json({ error: "Please choose a valid grade before publishing." });
        return;
      }
      const result = curriculumDb.bulkAssignGradeAndPublish(ids, grade, framework);
      res.json({ ...result, stats: curriculumDb.getStats() });
    }
  );
  app.get("/api/admin/curriculum/export", requireAdmin2, (_req, res) => {
    const stamp = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const snapshot = curriculumDb.exportDatabase();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="lutaplan-syllabus-backup-${stamp}.json"`
    );
    res.send(JSON.stringify(snapshot, null, 2));
  });
  app.post("/api/admin/curriculum/import", requireAdmin2, (req, res) => {
    try {
      const mode = req.body?.mode === "replace" ? "replace" : "merge";
      const payload = req.body?.data ?? req.body;
      const result = curriculumDb.importDatabase(payload, mode);
      res.json({ ...result, stats: curriculumDb.getStats() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Unable to import syllabus backup."
      });
    }
  });
  app.post("/api/admin/curriculum/dedupe", requireAdmin2, (_req, res) => {
    const result = curriculumDb.cleanupNearDuplicates();
    res.json({ ...result, stats: curriculumDb.getStats() });
  });
  app.post("/api/admin/curriculum/paste", requireAdmin2, (req, res) => {
    const body = req.body ?? {};
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: "No topics were found to import. Paste at least one topic line." });
      return;
    }
    const sanitized = rawItems.slice(0, 500).map((item) => ({
      framework: item.framework === "OBC" ? "OBC" : "CBC",
      grade: clampStr(item.grade, 80, ""),
      subject: clampStr(item.subject, 100, ""),
      term: item.term && ALLOWED_TERMS.includes(item.term) ? item.term : void 0,
      topicCode: clampStr(item.topicCode, 40, ""),
      topic: clampStr(item.topic, 220, ""),
      subtopics: Array.isArray(item.subtopics) ? item.subtopics.slice(0, 40).map((s) => ({
        code: clampStr(s.code, 40, ""),
        title: clampStr(s.title, 220, ""),
        outcomes: Array.isArray(s.outcomes) ? s.outcomes.slice(0, 30).map((o) => ({
          code: clampStr(o.code, 40, ""),
          description: clampStr(o.description, 500, "")
        })).filter((o) => o.description.length > 0) : []
      })) : [],
      competences: Array.isArray(item.competences) ? item.competences.slice(0, 30).map((c) => clampStr(c, 300, "")).filter(Boolean) : [],
      sourceReference: clampStr(item.sourceReference, 200, "")
    })).filter((x) => x.grade && x.subject && x.topic);
    if (sanitized.length === 0) {
      res.status(400).json({ error: "Each imported topic needs a grade, subject, and topic title." });
      return;
    }
    const result = curriculumDb.addPastedTopics({
      items: sanitized,
      sourceLabel: clampStr(body.sourceLabel, 180, "Pasted Scheme of Work"),
      publishImmediately: body.publishImmediately !== false,
      actor: "admin"
    });
    res.status(201).json({ ...result, stats: curriculumDb.getStats() });
  });
  app.post("/api/admin/curriculum/remove-seed", requireAdmin2, (_req, res) => {
    const result = curriculumDb.removeSeedRecords();
    res.json({ ...result, stats: curriculumDb.getStats() });
  });
  app.use("/api/planning", requireAdmin2);
  app.get("/api/planning/profile", (_req, res) => {
    res.json({ profile: planningDb.getProfile() });
  });
  app.put("/api/planning/profile", (req, res) => {
    const body = req.body ?? {};
    const saved = planningDb.saveProfile({
      teacherName: typeof body.teacherName === "string" ? clampStr(body.teacherName, 100) : void 0,
      tsNumber: typeof body.tsNumber === "string" ? clampStr(body.tsNumber, 50) : void 0,
      employeeNumber: typeof body.employeeNumber === "string" ? clampStr(body.employeeNumber, 50) : void 0,
      jobTitle: typeof body.jobTitle === "string" ? clampStr(body.jobTitle, 80) : void 0,
      schoolName: typeof body.schoolName === "string" ? clampStr(body.schoolName, 140) : void 0,
      district: typeof body.district === "string" ? clampStr(body.district, 80) : void 0,
      province: typeof body.province === "string" ? clampStr(body.province, 80) : void 0,
      department: typeof body.department === "string" ? clampStr(body.department, 100) : void 0,
      defaultBoys: body.defaultBoys !== void 0 ? clampInt(body.defaultBoys, 0, 150, 25) : void 0,
      defaultGirls: body.defaultGirls !== void 0 ? clampInt(body.defaultGirls, 0, 150, 25) : void 0,
      academicYear: typeof body.academicYear === "string" ? clampStr(body.academicYear, 12) : void 0,
      currentTerm: typeof body.currentTerm === "string" && ALLOWED_TERMS.includes(body.currentTerm) ? body.currentTerm : void 0,
      schoolLogoDataUrl: body.schoolLogoDataUrl === "" ? "" : typeof body.schoolLogoDataUrl === "string" ? sanitizeLogoDataUrl(body.schoolLogoDataUrl) : void 0,
      showSchoolLogo: typeof body.showSchoolLogo === "boolean" ? body.showSchoolLogo : void 0
    });
    res.json({ profile: saved });
  });
  app.get("/api/planning/summary", (_req, res) => {
    res.json(planningDb.getProgressionSummary());
  });
  app.get("/api/planning/records", (req, res) => {
    const typeParam = clampStr(req.query.type, 40, "");
    const type = ALLOWED_DOC_TYPES.includes(typeParam) ? typeParam : void 0;
    const fwParam = clampStr(req.query.framework, 10, "");
    const framework = ALLOWED_FRAMEWORKS.includes(fwParam) ? fwParam : void 0;
    const items = planningDb.listRecords({
      type,
      schemeId: clampStr(req.query.schemeId, 100, "") || void 0,
      forecastId: clampStr(req.query.forecastId, 100, "") || void 0,
      grade: clampStr(req.query.grade, 80, "") || void 0,
      subject: clampStr(req.query.subject, 100, "") || void 0,
      framework,
      q: clampStr(req.query.q, 120, "") || void 0
    });
    res.json({ items, total: items.length });
  });
  app.get("/api/planning/records/:id", (req, res) => {
    const rec = planningDb.getRecord(clampStr(req.params.id, 100, ""));
    if (!rec) {
      res.status(404).json({ error: "Teaching record not found." });
      return;
    }
    res.json({ record: rec });
  });
  app.post("/api/planning/records", (req, res) => {
    const body = req.body ?? {};
    const type = body.type;
    const framework = body.framework;
    if (!type || !ALLOWED_DOC_TYPES.includes(type)) {
      res.status(400).json({ error: "Valid document type is required." });
      return;
    }
    if (!framework || !ALLOWED_FRAMEWORKS.includes(framework)) {
      res.status(400).json({ error: "Valid framework (CBC or OBC) is required." });
      return;
    }
    if (!body.content || typeof body.content !== "object") {
      res.status(400).json({ error: "Document content is required." });
      return;
    }
    const saved = planningDb.createRecord({
      id: typeof body.id === "string" ? clampStr(body.id, 120) : void 0,
      type,
      title: typeof body.title === "string" ? clampStr(body.title, 220) : void 0,
      subject: clampStr(body.subject, 100, "General"),
      grade: clampStr(body.grade, 80, "Grade 5"),
      framework,
      content: body.content,
      schemeId: typeof body.schemeId === "string" ? clampStr(body.schemeId, 120) : void 0,
      weekNumber: body.weekNumber !== void 0 ? clampInt(body.weekNumber, 1, 20, 1) : void 0,
      forecastId: typeof body.forecastId === "string" ? clampStr(body.forecastId, 120) : void 0,
      dayOfWeek: typeof body.dayOfWeek === "string" ? clampStr(body.dayOfWeek, 20) : void 0,
      lessonPlanId: typeof body.lessonPlanId === "string" ? clampStr(body.lessonPlanId, 120) : void 0,
      sourceTopicIds: Array.isArray(body.sourceTopicIds) ? body.sourceTopicIds.slice(0, 30).map((s) => clampStr(s, 100)).filter(Boolean) : void 0,
      sourceOutcomeIds: Array.isArray(body.sourceOutcomeIds) ? body.sourceOutcomeIds.slice(0, 60).map((s) => clampStr(s, 140)).filter(Boolean) : void 0
    });
    res.status(201).json({ record: saved });
  });
  app.put("/api/planning/records/:id", (req, res) => {
    const id = clampStr(req.params.id, 120, "");
    const body = req.body ?? {};
    const result = planningDb.updateRecord(id, {
      title: typeof body.title === "string" ? clampStr(body.title, 220) : void 0,
      subject: typeof body.subject === "string" ? clampStr(body.subject, 100) : void 0,
      grade: typeof body.grade === "string" ? clampStr(body.grade, 80) : void 0,
      framework: typeof body.framework === "string" && ALLOWED_FRAMEWORKS.includes(body.framework) ? body.framework : void 0,
      content: body.content && typeof body.content === "object" ? body.content : void 0
    });
    if (!result) {
      res.status(404).json({ error: "Teaching record not found." });
      return;
    }
    res.json(result);
  });
  app.post("/api/planning/records/:id/ack-sync", (req, res) => {
    const updated = planningDb.acknowledgeSync(clampStr(req.params.id, 120, ""));
    if (!updated) {
      res.status(404).json({ error: "Teaching record not found." });
      return;
    }
    res.json({ record: updated });
  });
  app.delete("/api/planning/records/:id", (req, res) => {
    const ok = planningDb.deleteRecord(clampStr(req.params.id, 120, ""));
    if (!ok) {
      res.status(404).json({ error: "Teaching record not found." });
      return;
    }
    res.json({ ok: true });
  });
  app.get("/api/planning/notifications", (_req, res) => {
    res.json({ items: planningDb.listNotifications() });
  });
  app.post("/api/planning/notifications/:id/dismiss", (req, res) => {
    const ok = planningDb.dismissNotification(clampStr(req.params.id, 100, ""));
    res.json({ ok });
  });
  app.get("/api/planning/work-logs", (req, res) => {
    const statusParam = clampStr(req.query.status, 30, "");
    const validStatuses = [
      "planned",
      "completed",
      "partial",
      "not_completed"
    ];
    const items = planningDb.listWorkLogs({
      schemeId: clampStr(req.query.schemeId, 120, "") || void 0,
      grade: clampStr(req.query.grade, 80, "") || void 0,
      subject: clampStr(req.query.subject, 100, "") || void 0,
      status: statusParam && validStatuses.includes(statusParam) ? statusParam : void 0
    });
    const total = items.length;
    const completed = items.filter((i) => i.status === "completed").length;
    const partial = items.filter((i) => i.status === "partial").length;
    const notCompleted = items.filter((i) => i.status === "not_completed").length;
    const planned = items.filter((i) => i.status === "planned").length;
    const completionPct = total > 0 ? Math.round((completed + partial * 0.5) / total * 100) : 0;
    res.json({
      items,
      stats: { total, completed, partial, notCompleted, planned, completionPct }
    });
  });
  app.post("/api/planning/work-logs/sync-scheme", (req, res) => {
    const schemeId = clampStr(req.body?.schemeId, 120, "");
    if (!schemeId) {
      res.status(400).json({ error: "Valid schemeId is required." });
      return;
    }
    try {
      const result = planningDb.syncWorkLogsFromScheme(schemeId);
      res.json(result);
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : "Unable to sync work logs from scheme."
      });
    }
  });
  app.post("/api/planning/work-logs", (req, res) => {
    const body = req.body ?? {};
    const fw = body.framework;
    const entry = planningDb.createWorkLogEntry({
      schemeId: typeof body.schemeId === "string" ? clampStr(body.schemeId, 120) : void 0,
      forecastId: typeof body.forecastId === "string" ? clampStr(body.forecastId, 120) : void 0,
      framework: ALLOWED_FRAMEWORKS.includes(fw) ? fw : "CBC",
      grade: clampStr(body.grade, 80, "Grade 5"),
      subject: clampStr(body.subject, 100, "Mathematics"),
      term: clampStr(body.term, 20, "Term 1"),
      academicYear: clampStr(body.academicYear, 12, "2026"),
      weekNumber: clampInt(body.weekNumber, 1, 20, 1),
      plannedDate: clampStr(body.plannedDate, 60, ""),
      topic: clampStr(body.topic, 240, ""),
      subTopic: clampStr(body.subTopic, 240, ""),
      specificOutcome: clampStr(body.specificOutcome, 400, ""),
      status: body.status === "completed" || body.status === "partial" || body.status === "not_completed" ? body.status : "planned",
      dateTaught: clampStr(body.dateTaught, 30, ""),
      challengesEncountered: clampStr(body.challengesEncountered, 500, ""),
      remedialActivities: clampStr(body.remedialActivities, 500, ""),
      teacherRemarks: clampStr(body.teacherRemarks, 500, "")
    });
    res.status(201).json({ entry });
  });
  app.patch("/api/planning/work-logs/:id", (req, res) => {
    const id = clampStr(req.params.id, 120, "");
    const body = req.body ?? {};
    const updated = planningDb.updateWorkLogEntry(id, {
      status: body.status === "planned" || body.status === "completed" || body.status === "partial" || body.status === "not_completed" ? body.status : void 0,
      dateTaught: typeof body.dateTaught === "string" ? clampStr(body.dateTaught, 30) : void 0,
      challengesEncountered: typeof body.challengesEncountered === "string" ? clampStr(body.challengesEncountered, 500) : void 0,
      remedialActivities: typeof body.remedialActivities === "string" ? clampStr(body.remedialActivities, 500) : void 0,
      teacherRemarks: typeof body.teacherRemarks === "string" ? clampStr(body.teacherRemarks, 500) : void 0,
      topic: typeof body.topic === "string" ? clampStr(body.topic, 240) : void 0,
      subTopic: typeof body.subTopic === "string" ? clampStr(body.subTopic, 240) : void 0
    });
    if (!updated) {
      res.status(404).json({ error: "Record of Work entry not found." });
      return;
    }
    res.json({ entry: updated });
  });
  app.delete("/api/planning/work-logs/:id", (req, res) => {
    const ok = planningDb.deleteWorkLogEntry(clampStr(req.params.id, 120, ""));
    if (!ok) {
      res.status(404).json({ error: "Entry not found." });
      return;
    }
    res.json({ ok: true });
  });
  const handleDirectPlanPost = (forcedType) => (req, res) => {
    const body = req.body ?? {};
    const framework = body.framework === "OBC" ? "OBC" : "CBC";
    if (!body.content || typeof body.content !== "object") {
      res.status(400).json({ error: "Document content object is required." });
      return;
    }
    const saved = planningDb.createRecord({
      id: typeof body.id === "string" ? clampStr(body.id, 120) : void 0,
      type: forcedType,
      title: typeof body.title === "string" ? clampStr(body.title, 220) : void 0,
      subject: clampStr(body.subject, 100, "General"),
      grade: clampStr(body.grade, 80, "Grade 5"),
      framework,
      content: body.content,
      schemeId: typeof body.schemeId === "string" ? clampStr(body.schemeId, 120) : void 0,
      weekNumber: body.weekNumber !== void 0 ? clampInt(body.weekNumber, 1, 20, 1) : void 0,
      forecastId: typeof body.forecastId === "string" ? clampStr(body.forecastId, 120) : void 0,
      dayOfWeek: typeof body.dayOfWeek === "string" ? clampStr(body.dayOfWeek, 20) : void 0,
      lessonPlanId: typeof body.lessonPlanId === "string" ? clampStr(body.lessonPlanId, 120) : void 0,
      sourceTopicIds: Array.isArray(body.sourceTopicIds) ? body.sourceTopicIds.slice(0, 30).map((s) => clampStr(s, 100)).filter(Boolean) : void 0,
      sourceOutcomeIds: Array.isArray(body.sourceOutcomeIds) ? body.sourceOutcomeIds.slice(0, 60).map((s) => clampStr(s, 140)).filter(Boolean) : void 0
    });
    res.status(201).json({ record: saved });
  };
  app.post("/api/planning/schemes", handleDirectPlanPost("scheme"));
  app.post("/api/planning/forecasts", handleDirectPlanPost("weekly_forecast"));
  app.post("/api/planning/lesson-plans", handleDirectPlanPost("lesson_plan"));
  app.post("/api/planning/lesson-notes", handleDirectPlanPost("lesson_notes"));
  app.post("/api/planning/assessments", handleDirectPlanPost("assessment"));
  app.post("/api/generate-template", requireAuth, async (req, res) => {
    const body = req.body;
    const type = body.type;
    const framework = body.framework;
    if (!type || !ALLOWED_DOC_TYPES.includes(type)) {
      res.status(400).json({ error: "Invalid document type specified." });
      return;
    }
    if (!framework || !ALLOWED_FRAMEWORKS.includes(framework)) {
      res.status(400).json({ error: "Invalid curriculum framework (must be CBC or OBC)." });
      return;
    }
    const rawTerm = body.profile?.currentTerm;
    const safeTerm = rawTerm && ALLOWED_TERMS.includes(rawTerm) ? rawTerm : "Term 1";
    const grade = clampStr(body.grade, 80, "Grade 5");
    const subject = clampStr(body.subject, 100, "Mathematics");
    const topic = clampStr(body.topic, 180, "");
    const subTopic = clampStr(body.subTopic, 180, "");
    const specificOutcome = clampStr(body.specificOutcome, 400, "") || void 0;
    const assessmentSchedule = clampStr(body.assessmentSchedule, 200, "") || void 0;
    const topicIds = Array.isArray(body.topicIds) ? body.topicIds.slice(0, 200).map((id) => clampStr(id, 120)).filter(Boolean) : void 0;
    const subtopicIds = Array.isArray(body.subtopicIds) ? body.subtopicIds.slice(0, 400).map((id) => clampStr(id, 140)).filter(Boolean) : void 0;
    const outcomeIds = Array.isArray(body.outcomeIds) ? body.outcomeIds.slice(0, 600).map((id) => clampStr(id, 160)).filter(Boolean) : void 0;
    const serverTopicIds = topicIds?.filter((id) => !id.startsWith("synced-")) ?? [];
    const serverDbContext = serverTopicIds.length > 0 || type === "scheme" && !topicIds?.length ? curriculumDb.getCurriculumContext({
      framework,
      grade,
      subject,
      topicIds: serverTopicIds.length ? serverTopicIds : void 0,
      subtopicIds: subtopicIds?.length ? subtopicIds : void 0,
      outcomeIds: outcomeIds?.length ? outcomeIds : void 0
    }) : void 0;
    const clientSyncedTopics = body.curriculumContext?.topics?.filter((t) => t.id.startsWith("synced-")) ?? [];
    const dbContext = serverDbContext && serverDbContext.topics.length > 0 ? {
      ...serverDbContext,
      topics: [...serverDbContext.topics, ...clientSyncedTopics]
    } : body.curriculumContext?.topics?.length ? body.curriculumContext : serverDbContext;
    const safeLogo = sanitizeLogoDataUrl(body.profile?.schoolLogoDataUrl);
    const weeksCount = clampInt(body.weeksCount, 4, 14, 13);
    const lessonsPerWeek = clampInt(body.lessonsPerWeek, 1, 12, 5);
    const availablePeriods = clampInt(body.availablePeriods, 1, 200, weeksCount * lessonsPerWeek);
    const safeYear = clampStr(body.profile?.academicYear, 20, String((/* @__PURE__ */ new Date()).getFullYear()));
    const schemeId = typeof body.schemeId === "string" ? clampStr(body.schemeId, 120) : void 0;
    const forecastId = typeof body.forecastId === "string" ? clampStr(body.forecastId, 120) : void 0;
    const lessonPlanId = typeof body.lessonPlanId === "string" ? clampStr(body.lessonPlanId, 120) : void 0;
    const safeProfile = {
      teacherName: clampStr(body.profile?.teacherName, 120, "Teacher Name"),
      tsNumber: clampStr(body.profile?.tsNumber, 60, ""),
      employeeNumber: clampStr(body.profile?.employeeNumber, 60, ""),
      jobTitle: clampStr(body.profile?.jobTitle, 80, "Teacher"),
      schoolName: clampStr(body.profile?.schoolName, 140, "School Name"),
      district: clampStr(body.profile?.district, 80, ""),
      province: clampStr(body.profile?.province, 80, ""),
      department: clampStr(body.profile?.department, 100, ""),
      defaultBoys: clampInt(body.profile?.defaultBoys, 0, 200, 0),
      defaultGirls: clampInt(body.profile?.defaultGirls, 0, 200, 0),
      academicYear: safeYear,
      currentTerm: safeTerm
    };
    const ALLOWED_QTYPES = [
      "mcq",
      "true_false",
      "fill_blank",
      "short_answer",
      "structured",
      "practical",
      "competency_based"
    ];
    const ALLOWED_DIFF = [
      "foundational",
      "standard",
      "challenging",
      "mixed"
    ];
    const questionTypes = Array.isArray(body.questionTypes) ? body.questionTypes.filter((q) => ALLOWED_QTYPES.includes(q)) : void 0;
    const difficulty = body.difficulty && ALLOWED_DIFF.includes(body.difficulty) ? body.difficulty : "mixed";
    const document = buildDocumentFromTemplate({
      type,
      framework,
      grade,
      subject,
      term: safeTerm,
      academicYear: safeYear,
      topic,
      subTopic,
      specificOutcome,
      assessmentSchedule,
      weeksCount,
      lessonsPerWeek,
      availablePeriods,
      termStartDate: clampStr(body.termStartDate, 20, "") || void 0,
      weeklyTopicPlan: Array.isArray(body.weeklyTopicPlan) ? body.weeklyTopicPlan.slice(0, 14).map((w) => ({
        week: clampInt(w?.week, 1, 14, 1),
        topicId: typeof w?.topicId === "string" ? clampStr(w.topicId, 120) : void 0,
        topic: clampStr(w?.topic, 180, ""),
        subtopicIds: Array.isArray(w?.subtopicIds) ? w.subtopicIds.slice(0, 30).map((id) => clampStr(id, 140)).filter(Boolean) : void 0,
        subTopic: typeof w?.subTopic === "string" ? clampStr(w.subTopic, 320, "") || void 0 : void 0,
        isMilestone: Boolean(w?.isMilestone)
      })) : void 0,
      weekNumber: clampInt(body.weekNumber, 1, 14, 1),
      dayOfWeek: clampStr(body.dayOfWeek, 20, "") || void 0,
      durationMinutes: clampInt(body.durationMinutes, 20, 120, 40),
      totalMarks: clampInt(body.totalMarks, 10, 500, 50),
      questionCount: clampInt(body.questionCount, 3, 500, 12),
      difficulty,
      questionTypes,
      includeDiagrams: body.includeDiagrams !== false,
      classroomContext: Array.isArray(body.classroomContext) ? body.classroomContext.slice(0, 6).map((c) => clampStr(c, 80)).filter(Boolean) : [],
      customNotes: clampStr(body.customNotes, 1e3, "") || void 0,
      curriculumContext: dbContext,
      profile: safeProfile,
      schoolLogoDataUrl: safeLogo,
      schemeId,
      forecastId
    });
    res.json({
      document,
      generationMode: "template",
      lineage: {
        schemeId,
        forecastId,
        lessonPlanId,
        weekNumber: clampInt(body.weekNumber, 1, 14, 1),
        dayOfWeek: clampStr(body.dayOfWeek, 20, "") || void 0,
        sourceTopicIds: dbContext?.topics.map((t) => t.id) ?? [],
        sourceOutcomeIds: outcomeIds ?? []
      }
    });
  });
  app.post("/api/generate", requireAuth, async (req, res) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "No valid GEMINI_API_KEY is configured on this server. Click Build from Syllabus (No API) to create this document immediately using your selected topics, or add a valid key in server environment settings (GEMINI_API_KEY).",
        code: "AI_NOT_CONFIGURED"
      });
      return;
    }
    const body = req.body;
    const type = body.type;
    const framework = body.framework;
    if (!type || !ALLOWED_DOC_TYPES.includes(type)) {
      res.status(400).json({ error: "Invalid document type specified." });
      return;
    }
    if (!framework || !ALLOWED_FRAMEWORKS.includes(framework)) {
      res.status(400).json({ error: "Invalid curriculum framework (must be CBC or OBC)." });
      return;
    }
    const caller = req.caller;
    if (caller) {
      const check = checkUserEntitlement({
        uid: caller.uid,
        isAdmin: caller.isAdmin,
        action: "generate",
        docType: type,
        framework
      });
      if (!check.allowed) {
        res.status(check.statusCode || 402).json({
          error: check.error,
          code: check.code,
          usedThisMonth: check.usedThisMonth
        });
        return;
      }
    }
    const rawTerm = body.profile?.currentTerm;
    const safeTerm = rawTerm && ALLOWED_TERMS.includes(rawTerm) ? rawTerm : "Term 1";
    const grade = clampStr(body.grade, 80, "Grade 5");
    const subject = clampStr(body.subject, 100, "Mathematics");
    const topicIds = Array.isArray(body.topicIds) ? body.topicIds.slice(0, 200).map((id) => clampStr(id, 120)).filter(Boolean) : void 0;
    const subtopicIds = Array.isArray(body.subtopicIds) ? body.subtopicIds.slice(0, 400).map((id) => clampStr(id, 140)).filter(Boolean) : void 0;
    const outcomeIds = Array.isArray(body.outcomeIds) ? body.outcomeIds.slice(0, 600).map((id) => clampStr(id, 160)).filter(Boolean) : void 0;
    const serverTopicIds = topicIds?.filter((id) => !id.startsWith("synced-")) ?? [];
    const serverDbContext = serverTopicIds.length > 0 || type === "scheme" && !topicIds?.length ? curriculumDb.getCurriculumContext({
      framework,
      grade,
      subject,
      topicIds: serverTopicIds.length ? serverTopicIds : void 0,
      subtopicIds: subtopicIds?.length ? subtopicIds : void 0,
      outcomeIds: outcomeIds?.length ? outcomeIds : void 0
    }) : void 0;
    const clientSyncedTopics = body.curriculumContext?.topics?.filter((t) => t.id.startsWith("synced-")) ?? [];
    const dbContext = serverDbContext && serverDbContext.topics.length > 0 ? {
      ...serverDbContext,
      topics: [...serverDbContext.topics, ...clientSyncedTopics]
    } : body.curriculumContext?.topics?.length ? body.curriculumContext : serverDbContext;
    const safeLogo = sanitizeLogoDataUrl(body.profile?.schoolLogoDataUrl);
    const weeksCount = clampInt(body.weeksCount, 4, 14, 13);
    const lessonsPerWeek = clampInt(body.lessonsPerWeek, 1, 12, 5);
    const availablePeriods = clampInt(body.availablePeriods, 1, 200, weeksCount * lessonsPerWeek);
    const schemeId = typeof body.schemeId === "string" ? clampStr(body.schemeId, 120) : void 0;
    const forecastId = typeof body.forecastId === "string" ? clampStr(body.forecastId, 120) : void 0;
    const lessonPlanId = typeof body.lessonPlanId === "string" ? clampStr(body.lessonPlanId, 120) : void 0;
    const weekNumber = clampInt(body.weekNumber, 1, 14, 7);
    const dayOfWeek = typeof body.dayOfWeek === "string" ? clampStr(body.dayOfWeek, 20) : void 0;
    let upstreamDocContent;
    if (body.sourceDocumentContent && typeof body.sourceDocumentContent === "object") {
      const { schoolLogoDataUrl: _dropLogo, ...cleanedSource } = body.sourceDocumentContent;
      upstreamDocContent = cleanedSource;
    }
    const isAdminCaller = Boolean(caller?.isAdmin);
    if (!upstreamDocContent && isAdminCaller && type === "weekly_forecast" && schemeId) {
      const sRec = planningDb.getRecord(schemeId);
      if (sRec && sRec.content.kind === "scheme") {
        const wkRow = sRec.content.rows.find((r) => r.week === weekNumber);
        if (wkRow) upstreamDocContent = { schemeTitle: sRec.title, weekRow: wkRow };
      }
    } else if (!upstreamDocContent && isAdminCaller && type === "lesson_plan" && forecastId) {
      const fRec = planningDb.getRecord(forecastId);
      if (fRec && fRec.content.kind === "weekly_forecast") {
        const dayRow = dayOfWeek ? fRec.content.rows.find((r) => r.day.toUpperCase() === dayOfWeek.toUpperCase()) : fRec.content.rows[0];
        upstreamDocContent = { forecastTitle: fRec.title, dayRow, weekNumber: fRec.content.weekNumber };
      }
    } else if (!upstreamDocContent && isAdminCaller && type === "lesson_notes" && lessonPlanId) {
      const lpRec = planningDb.getRecord(lessonPlanId);
      if (lpRec && lpRec.content.kind === "lesson_plan") {
        const { schoolLogoDataUrl: _drop, ...cleanLp } = lpRec.content;
        upstreamDocContent = cleanLp;
      }
    }
    const ALLOWED_QTYPES = [
      "mcq",
      "true_false",
      "fill_blank",
      "short_answer",
      "structured",
      "practical",
      "competency_based"
    ];
    const ALLOWED_DIFF = [
      "foundational",
      "standard",
      "challenging",
      "mixed"
    ];
    const questionTypes = Array.isArray(body.questionTypes) ? body.questionTypes.filter((q) => ALLOWED_QTYPES.includes(q)) : void 0;
    const difficulty = body.difficulty && ALLOWED_DIFF.includes(body.difficulty) ? body.difficulty : "mixed";
    const questionCount = clampInt(body.questionCount, 3, 500, 12);
    const includeDiagrams = body.includeDiagrams !== false;
    const sanitizedPayload = {
      type,
      framework,
      grade,
      subject,
      topic: clampStr(body.topic, 300, "Core Curriculum Unit"),
      subTopic: clampStr(body.subTopic, 300, ""),
      specificOutcome: clampStr(body.specificOutcome, 400, ""),
      assessmentSchedule: clampStr(
        body.assessmentSchedule,
        140,
        "Week 5 Mid-Term & Weeks 12\u201313 End-of-Term Exams"
      ),
      weeksCount,
      lessonsPerWeek,
      availablePeriods,
      termStartDate: clampStr(body.termStartDate, 20, ""),
      weeklyTopicPlan: Array.isArray(body.weeklyTopicPlan) ? body.weeklyTopicPlan.slice(0, 14).map((item) => {
        const raw = item;
        return {
          week: clampInt(raw?.week, 1, 14, 1),
          topicId: typeof raw?.topicId === "string" ? clampStr(raw.topicId, 120) : void 0,
          topic: clampStr(raw?.topic, 240, ""),
          subtopicIds: Array.isArray(raw?.subtopicIds) ? raw.subtopicIds.slice(0, 30).map((id) => clampStr(id, 140)).filter(Boolean) : void 0,
          subTopic: typeof raw?.subTopic === "string" ? clampStr(raw.subTopic, 320, "") || void 0 : void 0,
          isMilestone: Boolean(raw?.isMilestone)
        };
      }).filter((item) => item.topic.length > 0) : void 0,
      weekNumber,
      dayOfWeek,
      durationMinutes: clampInt(body.durationMinutes, 30, 120, 40),
      eczLevel: clampStr(body.eczLevel, 100, "End-of-Term Assessment"),
      totalMarks: clampInt(body.totalMarks, 10, 500, 50),
      questionCount,
      difficulty,
      questionTypes,
      includeDiagrams,
      classroomContext: Array.isArray(body.classroomContext) ? body.classroomContext.slice(0, 8).map((c) => clampStr(c, 80)) : [],
      customNotes: clampStr(body.customNotes, 600, ""),
      schemeId,
      forecastId,
      lessonPlanId,
      sourceDocumentContent: upstreamDocContent,
      curriculumContext: dbContext,
      profile: {
        teacherName: clampStr(body.profile?.teacherName, 80, "Educator"),
        tsNumber: clampStr(body.profile?.tsNumber, 40, "TS-00000"),
        employeeNumber: clampStr(body.profile?.employeeNumber, 40, ""),
        jobTitle: clampStr(body.profile?.jobTitle, 60, "Class Teacher"),
        schoolName: clampStr(body.profile?.schoolName, 120, "School"),
        district: clampStr(body.profile?.district, 60, "Lusaka"),
        province: clampStr(body.profile?.province, 60, "Lusaka"),
        department: clampStr(body.profile?.department, 80, "Primary"),
        defaultBoys: clampInt(body.profile?.defaultBoys, 0, 120, 25),
        defaultGirls: clampInt(body.profile?.defaultGirls, 0, 120, 25),
        academicYear: clampStr(body.profile?.academicYear, 10, "2026"),
        currentTerm: safeTerm,
        showSchoolLogo: Boolean(body.profile?.showSchoolLogo)
      }
    };
    const wantsStream = String(req.headers.accept || "").includes("text/event-stream");
    const thinkingLevel = getThinkingLevelForDocType(sanitizedPayload.type);
    const finalizeDocument = (rawText) => {
      const parsed = JSON.parse(stripJsonCodeFences(rawText));
      parsed.kind = sanitizedPayload.type;
      parsed.schoolName = sanitizedPayload.profile.schoolName;
      if (safeLogo && sanitizedPayload.profile.showSchoolLogo !== false) {
        parsed.schoolLogoDataUrl = safeLogo;
      } else {
        delete parsed.schoolLogoDataUrl;
      }
      if (sanitizedPayload.type === "scheme") {
        parsed.weeksCount = weeksCount;
        parsed.lessonsPerWeek = lessonsPerWeek;
        parsed.availablePeriods = availablePeriods;
        parsed.termStartDate = sanitizedPayload.termStartDate;
        if (Array.isArray(parsed.rows)) {
          parsed.rows = parsed.rows.map((row, idx) => ({
            ...row,
            week: Number(row.week) || idx + 1,
            date: typeof row.date === "string" && row.date.trim() ? row.date : formatWeekDateRange(sanitizedPayload.termStartDate, idx),
            specificOutcome: String(row.specificOutcome || row.specificCompetences || ""),
            specificCompetences: String(row.specificCompetences || row.specificOutcome || ""),
            content: String(row.content || ""),
            assessmentMethods: String(row.assessmentMethods || ""),
            remarks: String(row.remarks || "")
          }));
        }
      } else if (sanitizedPayload.type === "weekly_forecast" && schemeId) {
        parsed.schemeId = schemeId;
      } else if (sanitizedPayload.type === "lesson_plan") {
        if (schemeId) parsed.schemeId = schemeId;
        if (forecastId) parsed.forecastId = forecastId;
        if (weekNumber) parsed.weekNumber = weekNumber;
        if (dayOfWeek) parsed.dayOfWeek = dayOfWeek;
      } else if (sanitizedPayload.type === "assessment") {
        parsed.framework = framework;
        parsed.difficulty = difficulty;
        parsed.questionTypes = questionTypes;
      }
      const diagramCapableTypes = /* @__PURE__ */ new Set([
        "assessment",
        "lesson_notes"
      ]);
      if (diagramCapableTypes.has(sanitizedPayload.type)) {
        if (!includeDiagrams) {
          delete parsed.diagrams;
        } else {
          const rawDiagrams = Array.isArray(parsed.diagrams) ? parsed.diagrams : [];
          const cleanedDiagrams = rawDiagrams.map((d) => {
            const svg = sanitizeDiagramSvg(String(d?.svg ?? ""));
            if (!svg) return null;
            return {
              title: clampStr(d?.title, 120, "Diagram"),
              caption: clampStr(d?.caption, 240, "") || void 0,
              svg
            };
          }).filter((d) => d !== null).slice(0, 3);
          parsed.diagrams = cleanedDiagrams.length > 0 ? cleanedDiagrams : buildDiagramsForTopic({
            subject: sanitizedPayload.subject,
            topic: sanitizedPayload.topic,
            subTopic: sanitizedPayload.subTopic || sanitizedPayload.topic,
            outcomes: sanitizedPayload.specificOutcome ? [sanitizedPayload.specificOutcome] : []
          });
        }
      }
      if (caller) {
        recordUserUsage(caller.uid);
      }
      return {
        document: parsed,
        groundedTopicsCount: dbContext?.topics.length ?? 0,
        lineage: {
          schemeId,
          forecastId,
          lessonPlanId,
          weekNumber,
          dayOfWeek,
          sourceTopicIds: topicIds,
          sourceOutcomeIds: outcomeIds
        }
      };
    };
    if (wantsStream) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no"
      });
      res.flushHeaders?.();
      const sendEvent = (event, data) => {
        if (res.writableEnded) return;
        res.write(`event: ${event}
data: ${JSON.stringify(data)}

`);
      };
      const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(": keep-alive\n\n");
        }
      }, 1e4);
      try {
        sendEvent("progress", {
          phase: "starting",
          message: "Connecting to curriculum planning engine...",
          chars: 0
        });
        const stream = await ai.interactions.create({
          model: MODEL_NAME,
          store: false,
          stream: true,
          generation_config: { thinking_level: thinkingLevel },
          system_instruction: buildSystemInstruction(sanitizedPayload.framework),
          input: buildGenerationPrompt(sanitizedPayload),
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: getSchemaForDocType(sanitizedPayload.type)
          }
        });
        let accumulated = "";
        let lastEmitAt = 0;
        let currentPhase = "starting";
        for await (const event of stream) {
          if (event.event_type === "interaction.created" && currentPhase === "starting") {
            currentPhase = "connected";
            sendEvent("progress", {
              phase: "connected",
              message: "Connected \u2014 preparing your syllabus context...",
              chars: 0
            });
          } else if (event.event_type === "step.start" && (currentPhase === "starting" || currentPhase === "connected")) {
            currentPhase = "thinking";
            sendEvent("progress", {
              phase: "thinking",
              message: "Organizing curriculum structure...",
              chars: 0
            });
          } else if (event.event_type === "step.delta" && event.delta.type === "text" && event.delta.text) {
            const isFirstText = accumulated.length === 0;
            accumulated += event.delta.text;
            const now = Date.now();
            if (isFirstText || now - lastEmitAt > 250) {
              currentPhase = "drafting";
              lastEmitAt = now;
              sendEvent("progress", {
                phase: "drafting",
                message: "Drafting curriculum-aligned sections...",
                chars: accumulated.length
              });
            }
          }
        }
        const rawText = accumulated.trim();
        if (!rawText) {
          sendEvent("error", {
            error: "Empty response received from the AI service.",
            code: "AI_EMPTY_RESPONSE",
            status: 502
          });
          res.end();
          return;
        }
        sendEvent("progress", {
          phase: "finalizing",
          message: "Formatting document preview...",
          chars: rawText.length
        });
        const result = finalizeDocument(rawText);
        sendEvent("complete", result);
        res.end();
      } catch (err) {
        console.error("Streaming Gemini API error:", err);
        const classified = classifyGeminiHttpError(err);
        sendEvent("error", {
          error: classified.error,
          code: classified.code,
          status: classified.status
        });
        res.end();
      } finally {
        clearInterval(heartbeat);
      }
      return;
    }
    try {
      const interaction = await withRetry(
        () => ai.interactions.create({
          model: MODEL_NAME,
          store: false,
          generation_config: { thinking_level: thinkingLevel },
          system_instruction: buildSystemInstruction(sanitizedPayload.framework),
          input: buildGenerationPrompt(sanitizedPayload),
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: getSchemaForDocType(sanitizedPayload.type)
          }
        })
      );
      const rawText = (interaction.output_text ?? "").trim();
      if (!rawText) {
        res.status(502).json({ error: "Empty response received from the AI service." });
        return;
      }
      res.json(finalizeDocument(rawText));
    } catch (err) {
      handleGeminiError(res, err);
    }
  });
  app.post("/api/refine", requireAuth, async (req, res) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: "No valid GEMINI_API_KEY is configured on this server, so automatic rewriting is unavailable. You can still edit every section manually using the Edit button.",
        code: "AI_NOT_CONFIGURED"
      });
      return;
    }
    const body = req.body;
    if (!body.type || !ALLOWED_DOC_TYPES.includes(body.type) || !body.document) {
      res.status(400).json({ error: "Valid document and document type are required." });
      return;
    }
    const docType = body.type;
    const instruction = clampStr(body.instruction, 400);
    if (!instruction) {
      res.status(400).json({ error: "Refinement instruction cannot be empty." });
      return;
    }
    const framework = body.framework && ALLOWED_FRAMEWORKS.includes(body.framework) ? body.framework : "CBC";
    const caller = req.caller;
    if (caller) {
      const check = checkUserEntitlement({
        uid: caller.uid,
        isAdmin: caller.isAdmin,
        action: "refine",
        docType,
        framework
      });
      if (!check.allowed) {
        res.status(check.statusCode || 402).json({
          error: check.error,
          code: check.code,
          usedThisMonth: check.usedThisMonth
        });
        return;
      }
    }
    const existingLogo = sanitizeLogoDataUrl(body.document.schoolLogoDataUrl);
    const docForPrompt = { ...body.document };
    delete docForPrompt.schoolLogoDataUrl;
    try {
      const interaction = await withRetry(
        () => ai.interactions.create({
          model: MODEL_NAME,
          store: false,
          generation_config: { thinking_level: "low" },
          system_instruction: buildSystemInstruction(framework),
          input: `Update the following Zambian teaching document JSON according to this teacher request: "${instruction}". Preserve the exact JSON structure, metadata, official topic codes, and curriculum alignment, modifying only the relevant pedagogical content, activities, aids, or questions.

Current document JSON:
${JSON.stringify(docForPrompt)}`,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: getSchemaForDocType(docType)
          }
        })
      );
      const rawText = (interaction.output_text ?? "").trim();
      if (!rawText) {
        res.status(502).json({ error: "Empty response received during refinement." });
        return;
      }
      const parsed = JSON.parse(stripJsonCodeFences(rawText));
      parsed.kind = docType;
      if (existingLogo) {
        parsed.schoolLogoDataUrl = existingLogo;
      }
      if (caller) {
        recordUserUsage(caller.uid);
      }
      res.json({ document: parsed });
    } catch (err) {
      handleGeminiError(res, err);
    }
  });
  app.get("/api/billing/entitlement", requireAuth, (req, res) => {
    const caller = req.caller;
    if (!caller) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    const result = checkUserEntitlement({
      uid: caller.uid,
      isAdmin: caller.isAdmin,
      action: "generate"
    });
    res.json(result);
  });
  app.get("/api/admin/billing/summary", requireAdmin2, (_req, res) => {
    res.json(getBillingGateSummary());
  });
  app.post("/api/admin/billing/config", requireAdmin2, (req, res) => {
    const body = req.body;
    if (typeof body.requirePaidAccess !== "boolean") {
      res.status(400).json({ error: "requirePaidAccess must be a boolean." });
      return;
    }
    const enabled = setRequirePaidAccess(body.requirePaidAccess);
    res.json({ ok: true, requirePaidAccess: enabled });
  });
  app.post("/api/admin/billing/sync-subscription", requireAdmin2, (req, res) => {
    const body = req.body;
    if (!body.uid || typeof body.uid !== "string" || !body.packageId || typeof body.packageId !== "string" || !body.packageName || !body.status || !body.expiresAt) {
      res.status(400).json({ error: "Invalid subscription snapshot payload." });
      return;
    }
    const allowedStatuses = ["active", "trial", "expired", "suspended"];
    if (!allowedStatuses.includes(body.status)) {
      res.status(400).json({ error: "Invalid subscription status." });
      return;
    }
    syncServerSubscription({
      uid: body.uid,
      email: typeof body.email === "string" ? body.email : "",
      packageId: body.packageId,
      packageName: String(body.packageName),
      status: body.status,
      expiresAt: String(body.expiresAt),
      monthlyAiQuota: Number(body.monthlyAiQuota ?? 0),
      unlimitedAi: Boolean(body.unlimitedAi),
      allowedFrameworks: Array.isArray(body.allowedFrameworks) ? body.allowedFrameworks : ["CBC", "OBC"],
      allowedDocTypes: Array.isArray(body.allowedDocTypes) ? body.allowedDocTypes : [...ALLOWED_DOC_TYPES],
      allowWordExport: Boolean(body.allowWordExport),
      allowRecordsOfWork: Boolean(body.allowRecordsOfWork),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    res.json({ ok: true });
  });
  app.delete("/api/admin/billing/subscriptions/:uid", requireAdmin2, (req, res) => {
    const uid = clampStr(req.params.uid, 128);
    if (!uid) {
      res.status(400).json({ error: "Valid subscriber uid is required." });
      return;
    }
    removeServerSubscription(uid);
    res.json({ ok: true });
  });
  app.post("/api/payments/webhook", async (req, res) => {
    const secret = (process.env.MOMO_WEBHOOK_SECRET || "").trim();
    if (secret.length < 16) {
      res.status(503).json({
        error: "Automated Mobile Money webhook is not configured. Set MOMO_WEBHOOK_SECRET (min 16 chars) in your server environment variables, or verify payments manually in Admin > Billing.",
        code: "WEBHOOK_NOT_CONFIGURED"
      });
      return;
    }
    const sig = String(
      req.headers["x-momo-signature"] || req.headers["x-webhook-signature"] || req.headers["x-signature"] || req.headers["verif-hash"] || ""
    );
    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
    const isFlutterwaveHash = typeof req.headers["verif-hash"] === "string" && req.headers["verif-hash"].length >= 16 && crypto6.timingSafeEqual(
      crypto6.createHash("sha256").update(req.headers["verif-hash"]).digest(),
      crypto6.createHash("sha256").update(secret).digest()
    );
    if (!isFlutterwaveHash && !verifyWebhookSignature(rawBody, sig)) {
      res.status(401).json({ error: "Invalid webhook signature." });
      return;
    }
    const payload = req.body ?? {};
    const nestedData = payload.data && typeof payload.data === "object" ? payload.data : payload;
    const reference = String(
      nestedData.reference || nestedData.transactionRef || nestedData.tx_ref || nestedData.lencoReference || nestedData.id || payload.reference || "unknown"
    ).trim();
    const provider = String(
      nestedData.provider || payload.provider || process.env.MOMO_PROVIDER || "mobile_money"
    ).trim();
    const amountZmw = Math.round(Number(nestedData.amountZmw ?? nestedData.amount ?? payload.amount ?? 0) || 0);
    const rawStatus = String(nestedData.status || payload.status || payload.event || "received").trim().toLowerCase();
    const isSuccess = ["paid", "successful", "success", "verified", "completed", "collection.successful"].includes(rawStatus);
    recordWebhookReceipt({
      reference,
      provider,
      amountZmw,
      status: rawStatus
    });
    let autoActivated = false;
    let activatedUid = null;
    if (isSuccess && reference && reference !== "unknown") {
      try {
        const allPayments = await appDb.listPayments();
        const target = allPayments.find(
          (p) => p.data.status === "pending" && String(p.data.transactionRef || "").trim().toLowerCase() === reference.toLowerCase()
        );
        if (target) {
          const expectedAmount = Math.round(Number(target.data.amountZmw) || 0);
          const amountOk = amountZmw <= 0 || expectedAmount <= 0 || amountZmw >= expectedAmount;
          if (amountOk) {
            const now = /* @__PURE__ */ new Date();
            const cycleDays = Math.max(1, Math.round(Number(target.data.billingCycleDays) || 30));
            const expiresAt = new Date(now.getTime() + cycleDays * 864e5).toISOString();
            const pkgId = String(target.data.packageId || "");
            const pkgDoc = pkgId ? await appDb.getDoc("packages", pkgId) : null;
            const pkgData = pkgDoc?.data ?? {};
            const uid = target.userId || String(target.data.userId || "");
            await appDb.upsertPayment({
              id: target.id,
              userId: uid,
              schoolId: target.schoolId || String(target.data.schoolId || "default-school"),
              data: {
                ...target.data,
                status: "verified",
                reviewedBy: `auto-webhook:${provider}`,
                reviewedAt: now.toISOString(),
                reviewNote: `Automatically verified via ${provider} webhook (${reference}).`
              }
            });
            if (uid) {
              const allowedDocTypes = Array.isArray(pkgData.allowedDocTypes) ? pkgData.allowedDocTypes : ALLOWED_DOC_TYPES;
              const allowedFrameworks = Array.isArray(pkgData.allowedFrameworks) ? pkgData.allowedFrameworks : ["CBC", "OBC"];
              const subPayload = {
                uid,
                email: String(target.data.userEmail || ""),
                displayName: String(target.data.userName || ""),
                schoolId: target.schoolId || String(target.data.schoolId || "default-school"),
                schoolName: String(target.data.schoolName || ""),
                packageId: pkgId,
                packageName: String(target.data.packageName || pkgData.name || "Package"),
                planType: target.data.planType === "school" ? "school" : "individual",
                maxTeachers: Math.max(1, Math.round(Number(target.data.teacherCount || pkgData.maxTeachers) || 1)),
                status: "active",
                source: "mobile_money",
                startsAt: now.toISOString(),
                expiresAt,
                monthlyAiQuota: Math.max(0, Math.round(Number(pkgData.monthlyAiQuota) || 80)),
                unlimitedAi: Boolean(pkgData.unlimitedAi),
                allowedFrameworks,
                allowedDocTypes,
                allowWordExport: Boolean(pkgData.allowWordExport ?? true),
                allowRecordsOfWork: Boolean(pkgData.allowRecordsOfWork ?? true),
                lastPaymentId: target.id,
                grantedBy: `auto-webhook:${provider}`,
                notes: `Auto-activated on verified payment ${reference}`
              };
              await appDb.upsertDoc("subscriptions", uid, subPayload);
              syncServerSubscription({
                uid,
                email: subPayload.email,
                packageId: subPayload.packageId,
                packageName: subPayload.packageName,
                status: "active",
                expiresAt: subPayload.expiresAt,
                monthlyAiQuota: subPayload.monthlyAiQuota,
                unlimitedAi: subPayload.unlimitedAi,
                allowedFrameworks: subPayload.allowedFrameworks,
                allowedDocTypes: subPayload.allowedDocTypes,
                allowWordExport: subPayload.allowWordExport,
                allowRecordsOfWork: subPayload.allowRecordsOfWork,
                updatedAt: now.toISOString()
              });
              autoActivated = true;
              activatedUid = uid;
            }
          }
        }
      } catch (err) {
        console.error("Webhook auto-activation error:", err);
      }
    }
    res.json({ ok: true, received: true, autoActivated, activatedUid });
  });
  app.use((err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    console.error(`Unhandled server error [${req.method} ${req.originalUrl}]:`, err);
    const status = typeof err?.status === "number" ? err.status : 500;
    const msg = err instanceof Error && err.message ? err.message : "Unexpected server error.";
    if (req.path.startsWith("/api/")) {
      res.status(status >= 400 && status < 600 ? status : 500).json({ error: msg });
      return;
    }
    res.status(status >= 400 && status < 600 ? status : 500).type("html").send(
      '<!doctype html><html><body style="font-family:sans-serif;background:#0B1730;color:#E8EEF8;padding:40px"><h2>Luta Plan encountered an unexpected error</h2><p>Please refresh the page or contact your administrator.</p></body></html>'
    );
  });
  const isCompiledServer = path6.extname(__filename) === ".js" || path6.extname(__filename) === ".mjs";
  const serveStaticProd = process.env.NODE_ENV === "production" || isCompiledServer && process.env.NODE_ENV !== "development";
  const disableHmr = process.env.DISABLE_HMR === "true";
  let viteServer = null;
  if (!serveStaticProd) {
    const ngAllowedHosts = (process.env.NG_ALLOWED_HOSTS || "").split(",").map((h) => h.trim()).filter(Boolean);
    const allowedHosts = Array.from(
      /* @__PURE__ */ new Set([".run.app", "localhost", "127.0.0.1", ...ngAllowedHosts])
    );
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts,
        ...disableHmr ? { hmr: false } : {}
      },
      appType: "spa"
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distPath = resolveFrontendDir();
    if (distPath) {
      const gzipCache = /* @__PURE__ */ new Map();
      app.get(/\.(js|css|svg|html)$/, async (req, res, next) => {
        if (!String(req.headers["accept-encoding"] || "").includes("gzip")) {
          next();
          return;
        }
        const safeRel = path6.normalize(req.path).replace(/^(\.\.(\/|\\|$))+/, "");
        const fullPath = path6.resolve(distPath, `.${path6.sep}${safeRel}`);
        if (!fullPath.startsWith(distPath + path6.sep) || !fs5.existsSync(fullPath)) {
          next();
          return;
        }
        try {
          let gz = gzipCache.get(fullPath);
          if (!gz) {
            const raw = fs5.readFileSync(fullPath);
            if (raw.length < 1024) {
              next();
              return;
            }
            const zlib = await import("node:zlib");
            gz = zlib.gzipSync(raw, { level: 6 });
            if (req.path.startsWith("/assets/")) gzipCache.set(fullPath, gz);
          }
          const mime = req.path.endsWith(".js") ? "application/javascript; charset=utf-8" : req.path.endsWith(".css") ? "text/css; charset=utf-8" : req.path.endsWith(".svg") ? "image/svg+xml" : "text/html; charset=utf-8";
          res.setHeader("Content-Type", mime);
          res.setHeader("Content-Encoding", "gzip");
          res.setHeader("Vary", "Accept-Encoding");
          if (req.path.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
          } else if (req.path.startsWith("/assets/")) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
          res.send(gz);
        } catch {
          next();
        }
      });
      app.use(
        express.static(distPath, {
          index: false,
          setHeaders: (res, filePath) => {
            if (filePath.endsWith(".html")) {
              res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
            } else if (filePath.includes(`${path6.sep}assets${path6.sep}`)) {
              res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            }
          }
        })
      );
      app.get("*", (req, res) => {
        if (req.path.startsWith("/api/")) {
          res.status(404).json({ error: "API endpoint not found." });
          return;
        }
        if (req.path.startsWith("/assets/")) {
          res.status(404).type("text/plain").send("Asset not found.");
          return;
        }
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        res.sendFile(path6.join(distPath, "index.html"), (err) => {
          if (err && !res.headersSent) {
            console.error("Failed to serve frontend index.html:", err);
            res.status(503).type("html").send(
              '<!doctype html><html><body style="font-family:sans-serif;background:#08414c;color:#ecf7f6;padding:40px"><h2>Luta Plan frontend temporarily unavailable</h2><p>Could not read <code>index.html</code> from the built frontend directory. Check file permissions for <code>web/</code> or <code>dist/</code>.</p></body></html>'
            );
          }
        });
      });
    } else {
      console.error("Production frontend build (web/ or dist/) not found next to server.js.");
      app.get("*", (req, res) => {
        if (req.path.startsWith("/api/")) {
          res.status(404).json({ error: "API endpoint not found." });
          return;
        }
        res.status(503).type("html").send(
          '<!doctype html><html><body style="font-family:sans-serif;background:#0B1730;color:#E8EEF8;padding:40px"><h2>Luta Plan frontend folder is missing</h2><p>The server started, but neither <code>web/index.html</code> nor <code>dist/index.html</code> was found next to <code>server.js</code>.</p><p>Build the frontend with <code>npm run build</code> so <code>dist/index.html</code> exists before starting the production server.</p></body></html>'
        );
      });
    }
  }
  const onListening = () => {
    console.log(`Luta Plan server listening on ${PORT}`);
  };
  const isManagedEnv = Boolean(
    process.env.PASSENGER_APP_ENV || process.env.LSNODE_SOCKET || process.env.LSNODE_ROOT
  );
  const httpServer = typeof PORT === "string" || isManagedEnv ? app.listen(PORT, onListening) : app.listen(PORT, "0.0.0.0", onListening);
  httpServer.keepAliveTimeout = 65e3;
  httpServer.headersTimeout = 66e3;
  const shutdown = (signal) => {
    console.log(`Received ${signal}, shutting down Luta Plan server...`);
    const finish = () => process.exit(0);
    const forceTimer = setTimeout(() => process.exit(0), 3e3);
    forceTimer.unref();
    httpServer.close(() => {
      if (viteServer) {
        viteServer.close().finally(finish);
      } else {
        finish();
      }
    });
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection:", reason);
});
startServer().catch((err) => {
  console.error("Failed to start Luta Plan server:", err);
  process.exit(1);
});
