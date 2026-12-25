/** @param {import('knex').Knex} knex */
exports.up = async function (knex) {
  await knex.schema.alterTable("short_links", (table) => {
    table.string("visit_key_hash", 64);
    table.bigInteger("visit_count").notNullable().defaultTo(0);
  });
};

/** @param {import('knex').Knex} knex */
exports.down = async function (knex) {
  await knex.schema.alterTable("short_links", (table) => {
    table.dropColumns("visit_key_hash", "visit_count");
  });
};
