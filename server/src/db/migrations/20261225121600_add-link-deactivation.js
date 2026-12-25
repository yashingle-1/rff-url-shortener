/** @param {import('knex').Knex} knex */
exports.up = async function (knex) {
  await knex.schema.alterTable("short_links", (table) => {
    table.string("management_key_hash", 64);
    table.timestamp("disabled_at", { useTz: true });
  });
};

/** @param {import('knex').Knex} knex */
exports.down = async function (knex) {
  await knex.schema.alterTable("short_links", (table) => {
    table.dropColumns("management_key_hash", "disabled_at");
  });
};
