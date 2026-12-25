/** @param {import('knex').Knex} knex */
exports.up = async function (knex) {
  await knex.schema.alterTable("short_links", (table) => {
    table.timestamp("expires_at", { useTz: true });
  });
};

/** @param {import('knex').Knex} knex */
exports.down = async function (knex) {
  await knex.schema.alterTable("short_links", (table) => {
    table.dropColumn("expires_at");
  });
};
