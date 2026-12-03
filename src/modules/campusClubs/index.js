const express = require("express");
const { query, getDbPool } = require("../../config/db");
const { successResponse, errorResponse } = require("../../utils/response");
const { authenticate, authorize } = require("../../middleware/auth");
const ROLES = require("../../constants/roles");
const SEED_CLUBS = require("./seed");

/*
 * Clubs & Societies page (/campus-life/clubs-societies), below NSS and NCC.
 * NSS and NCC are not part of this list. A club holds the same fields as a
 * school's club (schools.content.clubs, see the frontend's clubModel.js), kept
 * as JSON in `data`, and is tagged as belonging to the university or a school.
 * The card fields are copied into their own columns for easy reading.
 */

const router = express.Router();

const LEVELS = { UNIVERSITY: "university", SCHOOL: "school" };
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_CLUBS = 200;

const clean = (value) => (typeof value === "string" ? value.trim() : "");

const slugify = (value) =>
  clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

// ── Schema Bootstrap (promise-based lock to avoid concurrent queries) ──
let schemaPromise = null;
const ensureSchema = () => {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const existing = await query(`SELECT to_regclass('public.campus_clubs') AS name`);
      const isNew = !existing.rows[0].name;

      await query(`
        CREATE TABLE IF NOT EXISTS campus_clubs (
          id SERIAL PRIMARY KEY,
          slug VARCHAR(80) NOT NULL DEFAULT '',
          name VARCHAR(200) NOT NULL,
          tagline VARCHAR(300) NOT NULL DEFAULT '',
          category VARCHAR(50) NOT NULL DEFAULT 'Other',
          banner TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          level VARCHAR(20) NOT NULL DEFAULT 'university',
          school_code VARCHAR(50) NOT NULL DEFAULT '',
          is_active BOOLEAN NOT NULL DEFAULT true,
          sort_order INTEGER NOT NULL DEFAULT 0,
          data JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
        )
      `);
      // Tables created by the first version of this module lack these two.
      await query(`ALTER TABLE campus_clubs ADD COLUMN IF NOT EXISTS slug VARCHAR(80) NOT NULL DEFAULT ''`);
      await query(`ALTER TABLE campus_clubs ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb`);

      // Seed only on first creation, so an admin who deletes every club does not get them back.
      if (isNew) {
        const client = await getDbPool().connect();
        try {
          await client.query("BEGIN");
          await insertClubs(client, SEED_CLUBS.map((club) => ({ ...club, level: LEVELS.UNIVERSITY, schoolCode: "" })));
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      }

      // Rows from the first version hold only the card fields: fill in the full club,
      // from the matching seed club when there is one.
      const bare = await query(`SELECT * FROM campus_clubs WHERE data = '{}'::jsonb`);
      for (const row of bare.rows) {
        const seed = SEED_CLUBS.find((club) => club.name === row.name);
        const data = {
          ...(seed || {}),
          name: row.name,
          tagline: row.tagline,
          category: row.category,
          banner: row.banner,
          description: row.description,
          isActive: row.is_active,
        };
        const slug = row.slug || seed?.id || `${slugify(row.name) || "club"}-${row.id}`;
        delete data.id;
        await query(`UPDATE campus_clubs SET slug = $1, data = $2 WHERE id = $3`, [slug, data, row.id]);
      }
    })().catch((error) => {
      schemaPromise = null; // retry on the next request instead of failing forever
      throw error;
    });
  }
  return schemaPromise;
};

/** Inserts clubs (already checked) in the given order, using the given client. */
async function insertClubs(client, clubs) {
  for (const [index, club] of clubs.entries()) {
    const { id, level, schoolCode, ...data } = club;
    await client.query(
      `INSERT INTO campus_clubs (slug, name, tagline, category, banner, description, level, school_code, is_active, sort_order, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        clean(data.name).slice(0, 200),
        clean(data.tagline).slice(0, 300),
        clean(data.category).slice(0, 50) || "Other",
        clean(data.banner),
        clean(data.description),
        level,
        schoolCode || "",
        data.isActive !== false,
        index,
        data,
      ]
    );
  }
}

// The stored club, with its URL id and owner, in the shape the frontend's clubModel reads.
const toClub = (row) => ({
  ...row.data,
  id: row.slug,
  name: row.name,
  tagline: row.tagline,
  category: row.category,
  banner: row.banner,
  description: row.description,
  isActive: row.is_active,
  level: row.level,
  schoolCode: row.school_code || null,
});

/** Checks the whole list sent by the admin dashboard; returns the clubs to store, or the errors. */
const readClubList = async (body) => {
  const list = Array.isArray(body?.clubs) ? body.clubs : null;
  if (!list) return { errors: [{ field: "clubs", message: "Send the full list of clubs" }] };
  if (list.length > MAX_CLUBS) return { errors: [{ field: "clubs", message: `At most ${MAX_CLUBS} clubs` }] };

  const schoolRows = await query(`SELECT UPPER(code) AS code FROM schools`);
  const schoolCodes = new Set(schoolRows.rows.map((row) => row.code));
  const seen = new Set();
  const errors = [];

  const clubs = list.map((raw, index) => {
    const club = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
    const label = clean(club.name) || `Club ${index + 1}`;
    const fail = (field, message) => errors.push({ field: `clubs[${index}].${field}`, message: `${label}: ${message}` });

    club.id = clean(club.id).toLowerCase();
    club.level = clean(club.level).toLowerCase() || LEVELS.UNIVERSITY;
    club.schoolCode = clean(club.schoolCode).toUpperCase();

    if (!clean(club.name)) fail("name", "Club name is required");
    if (!clean(club.description)) fail("description", "Add a short description of the club");
    if (!SLUG_PATTERN.test(club.id) || club.id.length > 80) fail("id", "Invalid club link id");
    else if (seen.has(club.id)) fail("id", `Another club already uses the link id "${club.id}"`);
    seen.add(club.id);

    if (!Object.values(LEVELS).includes(club.level)) fail("level", "Choose University or School");
    if (club.level === LEVELS.SCHOOL) {
      if (!club.schoolCode) fail("schoolCode", "Choose the school this club belongs to");
      else if (!schoolCodes.has(club.schoolCode)) fail("schoolCode", `No school found with code ${club.schoolCode}`);
    } else {
      club.schoolCode = "";
    }
    return club;
  });

  return { clubs, errors };
};

// ══════════════════════════════════════════
// PUBLIC — Visible clubs for the Clubs & Societies page and club pages
// ══════════════════════════════════════════
router.get("/campus-clubs", async (req, res) => {
  try {
    await ensureSchema();
    const result = await query(
      `SELECT * FROM campus_clubs WHERE is_active = true ORDER BY sort_order ASC, id ASC`
    );
    return successResponse(res, "Clubs fetched", result.rows.map(toClub));
  } catch (error) {
    console.error("Campus clubs fetch error:", error.message);
    return errorResponse(res, "Failed to fetch clubs", [], 500);
  }
});

// ══════════════════════════════════════════
// ADMIN — The whole list, like a school's clubs
// ══════════════════════════════════════════

// List all (including hidden)
router.get(
  "/admin/campus-clubs",
  authenticate,
  authorize(ROLES.SUPER_ADMIN),
  async (req, res) => {
    try {
      await ensureSchema();
      const result = await query(`SELECT * FROM campus_clubs ORDER BY sort_order ASC, id ASC`);
      return successResponse(res, "All clubs fetched", result.rows.map(toClub));
    } catch (error) {
      console.error("Admin campus clubs list error:", error.message);
      return errorResponse(res, "Failed to fetch clubs", [], 500);
    }
  }
);

// Save — body: { clubs: [...] }, the full list in display order. Replaces the stored list.
router.put(
  "/admin/campus-clubs",
  authenticate,
  authorize(ROLES.SUPER_ADMIN),
  async (req, res) => {
    try {
      await ensureSchema();
      const { clubs, errors } = await readClubList(req.body);
      if (errors.length) return errorResponse(res, "Validation failed", errors, 400);

      const client = await getDbPool().connect();
      try {
        await client.query("BEGIN");
        await client.query(`DELETE FROM campus_clubs`);
        await insertClubs(client, clubs);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }

      const result = await query(`SELECT * FROM campus_clubs ORDER BY sort_order ASC, id ASC`);
      return successResponse(res, "Clubs saved", result.rows.map(toClub));
    } catch (error) {
      console.error("Admin campus clubs save error:", error.message);
      return errorResponse(res, "Failed to save clubs", [], 500);
    }
  }
);

module.exports = router;
