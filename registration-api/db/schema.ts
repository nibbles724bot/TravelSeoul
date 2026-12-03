import {sqliteTable,text,integer} from 'drizzle-orm/sqlite-core';
export const registrations=sqliteTable('registrations',{id:text('id').primaryKey(),name:text('name').notNull(),people:integer('people').notNull(),date:text('date').notNull().default(''),memo:text('memo').notNull().default(''),participation:text('participation').notNull().default('joining'),createdAt:text('created_at').notNull()});
