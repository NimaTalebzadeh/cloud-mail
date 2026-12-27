import { and, asc, count, desc, eq, exists, gt, inArray, lt, max, or, sql } from 'drizzle-orm';
import orm from '../entity/orm';
import user from '../entity/user';
import role from '../entity/role';
import folder from '../entity/folder';
import email from '../entity/email';
import { isDel } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

const folderService = {

	list(c, userId) {
		return orm(c).select({ folderId: folder.folderId, name: folder.name }).from(folder)
			.where(eq(folder.userId, userId)).orderBy(asc(folder.sort), asc(folder.folderId)).all();
	},

	async save(c, userId, name, folderId) {
		if (typeof name !== 'string' || !name.trim()) {
			throw new BizError(t('folderNameRequired'));
		}
		name = name.trim();
		if ([...name].length > 50) {
			throw new BizError(t('folderNameTooLong'));
		}
		const duplicate = await orm(c).select({ folderId: folder.folderId }).from(folder)
			.where(and(eq(folder.userId, userId), sql`${folder.name} COLLATE NOCASE = ${name}`)).get();
		if (duplicate && duplicate.folderId !== folderId) {
			throw new BizError(t('folderDuplicate'));
		}
		if (folderId === undefined) {
			const added = await orm(c).insert(folder).select(orm(c).select({
				folderId: sql`NULL`,
				userId: user.userId,
				name: sql`${name}`,
				sort: sql`COALESCE(${max(folder.sort)}, 0) + 1`,
				createTime: folder.createTime.default
			}).from(user)
				.leftJoin(role, eq(role.roleId, user.type))
				.leftJoin(folder, eq(folder.userId, user.userId))
				.where(eq(user.userId, userId))
				.groupBy(user.userId)
				.having(or(
					eq(user.email, c.env.admin ?? null),
					eq(role.folderCount, 0),
					lt(count(folder.folderId), role.folderCount)
				))
			).returning({ folderId: folder.folderId }).get();
			if (!added) {
				throw new BizError(t('folderLimit'), 403);
			}
			return added.folderId;
		} else {
			const updated = await orm(c).update(folder).set({ name })
				.where(this.ownedFolder(userId, folderId)).returning({ folderId: folder.folderId }).get();
			if (!updated) {
				throw new BizError(t('folderMissing'));
			}
		}
	},

	async sort(c, userId, { folderId, direction }) {
		if (!Number.isSafeInteger(folderId) || folderId <= 0 || !['up', 'down'].includes(direction)) {
			return;
		}
		const up = direction === 'up';
		const currentSort = orm(c).select({ sort: folder.sort }).from(folder).where(this.ownedFolder(userId, folderId));
		const neighbor = orm(c).select({ folderId: folder.folderId, sort: folder.sort }).from(folder)
			.where(and(eq(folder.userId, userId), up ? lt(folder.sort, currentSort) : gt(folder.sort, currentSort)))
			.orderBy(up ? desc(folder.sort) : asc(folder.sort))
			.limit(1).as('neighbor');

		await orm(c).update(folder).set({
			sort: sql`CASE WHEN ${folder.folderId} = ${folderId} THEN ${neighbor.sort} ELSE ${currentSort} END`
		}).from(neighbor).where(and(
			eq(folder.userId, userId),
			or(eq(folder.folderId, folderId), eq(folder.folderId, neighbor.folderId))
		)).run();
	},

	async delete(c, userId, folderId) {
		await orm(c).batch([
			orm(c).update(email).set({ folderId: 0 }).where(and(
				eq(email.userId, userId), eq(email.folderId, folderId), sql`${email.folderId} > 0`
			)),
			orm(c).delete(folder).where(this.ownedFolder(userId, folderId))
		]);
	},

	async move(c, userId, { folderId, emailIds }) {
		if (!Number.isSafeInteger(folderId) || folderId < 0 || !Array.isArray(emailIds) ||
			!emailIds.length || emailIds.length > 95 || !emailIds.every(Number.isSafeInteger)) {
			throw new BizError(t('folderInvalid'));
		}
		const target = orm(c).select({ folderId: folder.folderId }).from(folder).where(this.ownedFolder(userId, folderId));
		const moved = await orm(c).update(email).set({ folderId }).where(and(
			eq(email.userId, userId), eq(email.isDel, isDel.NORMAL), inArray(email.emailId, emailIds),
			folderId ? exists(target) : undefined
		)).returning({ emailId: email.emailId }).all();
		if (!moved.length) {
			throw new BizError(t('folderInvalid'));
		}
		return moved.map(row => row.emailId);
	},

	ownedFolder(userId, folderId) {
		if (!Number.isSafeInteger(folderId) || folderId < 0) {
			throw new BizError(t('folderInvalid'));
		}
		return and(eq(folder.userId, userId), eq(folder.folderId, folderId));
	}
};

export default folderService;
