import { onTestFinished } from 'vitest';
import { MuxusDatabase } from '../../../server/src/persistence/database.js';

export function memoryDatabase(): MuxusDatabase {
  const database = new MuxusDatabase(':memory:');
  onTestFinished(() => database.close());
  return database;
}
