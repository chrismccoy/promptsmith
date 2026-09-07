import { config } from '../config/index.js';
import { openDatabase } from '../db/database.js';

const file = process.argv[2] ?? config.db.file;

openDatabase(file).close();
console.log(`Database ready at ${file}`);
