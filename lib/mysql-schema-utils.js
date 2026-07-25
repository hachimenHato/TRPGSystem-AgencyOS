function escapeSqlString(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "''");
}

function quoteIdentifier(identifier) {
  return `\`${String(identifier).replace(/`/g, '``')}\``;
}

async function columnExists(pool, tableName, columnName) {
  const [rows] = await pool.query(
    `SELECT 1
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?
     LIMIT 1`,
    [tableName, columnName]
  );
  return rows.length > 0;
}

async function foreignKeyExists(pool, tableName, constraintName) {
  const [rows] = await pool.query(
    `SELECT 1
     FROM information_schema.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY'
     LIMIT 1`,
    [tableName, constraintName]
  );
  return rows.length > 0;
}

async function tableExists(pool, tableName) {
  const [rows] = await pool.query(
    `SELECT 1
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
     LIMIT 1`,
    [tableName]
  );
  return rows.length > 0;
}

async function ensureColumn(pool, tableName, columnName, definition) {
  if (await columnExists(pool, tableName, columnName)) return;
  await pool.query(`ALTER TABLE ${quoteIdentifier(tableName)} ADD COLUMN ${quoteIdentifier(columnName)} ${definition}`);
}

async function applyTableComment(pool, tableName, comment) {
  await pool.query(`ALTER TABLE ${quoteIdentifier(tableName)} COMMENT = '${escapeSqlString(comment)}'`);
}

async function applyColumnComment(pool, tableName, columnName, definition, comment) {
  await pool.query(
    `ALTER TABLE ${quoteIdentifier(tableName)}
     MODIFY COLUMN ${quoteIdentifier(columnName)} ${definition} COMMENT '${escapeSqlString(comment)}'`
  );
}

async function applyTableAndColumnComments(pool, tableName, tableComment, columns) {
  const [rows] = await pool.query(
    `SELECT t.TABLE_COMMENT AS tableComment,
            c.COLUMN_NAME AS columnName,
            c.COLUMN_COMMENT AS columnComment
     FROM information_schema.TABLES t
     LEFT JOIN information_schema.COLUMNS c
       ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
     WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = ?
     ORDER BY c.ORDINAL_POSITION`,
    [tableName]
  );
  if (rows.length === 0) return;

  if (String(rows[0].tableComment || '') !== String(tableComment || '')) {
    await applyTableComment(pool, tableName, tableComment);
  }

  const existingComments = new Map(
    rows
      .filter(row => row.columnName)
      .map(row => [String(row.columnName), String(row.columnComment || '')])
  );
  for (const column of columns) {
    if (existingComments.has(column.name) && existingComments.get(column.name) !== String(column.comment || '')) {
      await applyColumnComment(pool, tableName, column.name, column.definition, column.comment);
    }
  }
}

module.exports = {
  applyTableAndColumnComments,
  columnExists,
  ensureColumn,
  foreignKeyExists
};
