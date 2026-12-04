import {sqliteTable,text,integer} from 'drizzle-orm/sqlite-core';
export const registrations=sqliteTable('registrations',{id:text('id').primaryKey(),name:text('name').notNull(),people:integer('people').notNull(),date:text('date').notNull().default(''),memo:text('memo').notNull().default(''),participation:text('participation').notNull().default('joining'),passportSubmitted:integer('passport_submitted').notNull().default(0),createdAt:text('created_at').notNull()});

export const tripWishes=sqliteTable('trip_wishes',{id:text('id').primaryKey(),author:text('author').notNull(),title:text('title').notNull(),day:integer('day').notNull().default(0),body:text('body').notNull(),createdAt:text('created_at').notNull()});
export const wishComments=sqliteTable('wish_comments',{id:text('id').primaryKey(),wishId:text('wish_id').notNull(),author:text('author').notNull(),body:text('body').notNull(),createdAt:text('created_at').notNull()});
