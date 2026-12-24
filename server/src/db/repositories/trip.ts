import type { ClientSession } from "mongoose";
import { Trip, memberInitials, memberShortName, type TripRepository, type TripSummary, type TripSnapshot, type MemberSnapshot, type DaySnapshot, type TripIntake } from "../../services/rules/trip";
import { DomainError } from "../../services/rules/shared/errors";
import { expenseMinor, expenseScale, expenseAllocations } from "../../services/rules/trip/expense-money";
import type { MongoDatabase } from "../connection";
import type { MemberProfileUpdate, SyncedMemberTrip } from "../../services/user/profile-projection-service";

export const conflict = () => new DomainError("trip_write_conflict", "Trip changed. Reload it before saving again.");
/** All compound reads use one snapshot; all compound writes contend on the trip revision. */
export class MongoTripRepository implements TripRepository {
  constructor(readonly db: MongoDatabase, readonly session?: ClientSession) {}
  private transaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.session ? work(this.session) : this.db.transaction(work);
  }
  async bump(id: string, session: ClientSession, expectedVersion?: number) {
    const row = await this.db.models.trips.findOneAndUpdate({ id, ...(expectedVersion === undefined ? {} : { version: expectedVersion }) }, { $inc: { version: 1 } }, { session, returnDocument: "after", runValidators: true }).lean();
    if (!row) throw conflict();
    return row.version;
  }
  async findById(id: string): Promise<Trip | null> {
    return this.transaction(async session => {
      const m = this.db.models;
      const base = await m.trips.findOne({ id }).session(session).lean();
      if (!base) return null;
      const members = await m.members.find({ tripId: id }, { _id: 0, tripId: 0, order: 0 }).sort({ order: 1 }).session(session).lean();
      const days = await m.days.find({ tripId: id }, { _id: 0, tripId: 0 }).sort({ number: 1 }).session(session).lean();
      const stops = await m.stops.find({ tripId: id }, { _id: 0, tripId: 0 }).sort({ order: 1 }).session(session).lean();
      const votes = await m.votes.find({ tripId: id }).session(session).lean();
      const comments = await m.comments.find({ tripId: id }).sort({ order: 1 }).session(session).lean();
      const expenses = await m.expenses.find({ tripId: id }).sort({ createdOrder: 1 }).session(session).lean();
      return Trip.fromSnapshot({ ...(base.finance ? { finance: base.finance } : {}), id: base.id, title: base.title, status: base.status, currency: base.currency, version: base.version, startDate: base.startDate, endDate: base.endDate, ownerId: base.ownerId, coverUrl: base.coverUrl, intake: base.intake, agentSeedPending: base.agentSeedPending, members, days,
        stops: stops.map(s => ({ ...s, votes: votes.filter(v => v.stopId === s.id).map(v => v.memberId), comments: comments.filter(c => c.stopId === s.id).map(c => ({ author: c.author, timeLabel: c.timeLabel, text: c.text })) })),
        expenses: expenses.map(e => ({ id: e.id, description: e.description, payer: e.payer, amount: e.amountMinor / e.scale, currency: e.currency, category: e.category, participants: e.participants, whenLabel: e.whenLabel, createdOrder: e.createdOrder, ...(e.allocations ? { allocations: Object.fromEntries(Object.entries(e.allocations).map(([id, value]) => [id, value / e.scale])) } : {}) })),
      });
    });
  }
  async findSummaries(userId: string): Promise<TripSummary[]> {
    return this.transaction(async session => {
      const m = this.db.models;
      const tripIds = await m.members.distinct("tripId", { userId }).session(session);
      if (tripIds.length === 0) return [];
      const rows = await m.trips.find({ id: { $in: tripIds } }).sort({ createdAt: -1 }).session(session).lean();
      if (rows.length === 0) return [];
      const memberRows = await m.members
        .find(
          { tripId: { $in: tripIds } },
          { _id: 0, tripId: 1, id: 1, name: 1, initials: 1, avatarBg: 1, avatarFg: 1, image: 1, isCurrentUser: 1 },
        )
        .sort({ order: 1 })
        .session(session)
        .lean();
      const stopRows = await m.stops
        .find(
          { tripId: { $in: tripIds } },
          { _id: 0, tripId: 1, transit: 1, lat: 1, lng: 1 },
        )
        .sort({ order: 1 })
        .session(session)
        .lean();
      const membersByTrip = new Map<string, typeof memberRows>();
      for (const member of memberRows) {
        const list = membersByTrip.get(member.tripId);
        if (list) list.push(member);
        else membersByTrip.set(member.tripId, [member]);
      }
      const stopCounts = new Map<string, number>();
      const locatedByTrip = new Map<string, { lat: number; lng: number }>();
      for (const stop of stopRows) {
        stopCounts.set(stop.tripId, (stopCounts.get(stop.tripId) ?? 0) + 1);
        if (!stop.transit && !locatedByTrip.has(stop.tripId)) {
          locatedByTrip.set(stop.tripId, { lat: stop.lat, lng: stop.lng });
        }
      }
      return rows.map(row => {
        const members = [...(membersByTrip.get(row.id) ?? [])].sort(
          (a, b) => Number(b.id === row.ownerId) - Number(a.id === row.ownerId),
        );
        return {
          id: row.id,
          title: row.title,
          startLabel: row.startDate,
          endLabel: row.endDate,
          status: row.status,
          currency: row.currency,
          coverColor: row.coverColor,
          coverUrl: row.coverUrl,
          memberCount: members.length,
          stopCount: stopCounts.get(row.id) ?? 0,
          createdAt: row.createdAt.toISOString(),
          creatorName: members[0]?.name ?? "",
          members: members.map(({ id, name, initials, avatarBg, avatarFg, image, isCurrentUser }) => ({
            id,
            name,
            initials,
            avatarBg,
            avatarFg,
            image,
            isCurrentUser,
          })),
          location: locatedByTrip.get(row.id) ?? null,
        };
      });
    });
  }
  async create(trip: Trip): Promise<void> {
    await this.transaction(async session => {
      const { members, days, stops, expenses, ...base } = trip.toSnapshot();
      const m = this.db.models;
      await m.trips.create([{ ...base, coverColor: days[0]?.color ?? "#3f6fc9" }], { session });
      if (members.length > 0) await m.members.insertMany(members.map((member, order) => ({ ...member, tripId: base.id, order })), { session });
      if (days.length > 0) await m.days.insertMany(days.map(day => ({ ...day, tripId: base.id })), { session });
      await this.writeStops({ ...base, members, days, stops, expenses }, session);
      await this.writeExpenses({ ...base, members, days, stops, expenses }, session);
    });
  }
  async addMember(tripId: string, member: MemberSnapshot) {
    await this.transaction(async session => {
      await this.bump(tripId, session);
      const m = this.db.models.members;
      if (member.userId && await m.exists({ tripId, userId: member.userId }).session(session)) return;
      const last = await m.findOne({ tripId }).sort({ order: -1 }).session(session).lean();
      await m.create([{ ...member, tripId, order: (last?.order ?? -1) + 1 }], { session });
    });
  }
  async syncMemberProfile(userId: string, profile: MemberProfileUpdate): Promise<SyncedMemberTrip[]> {
    if (profile.name === undefined && profile.image === undefined) return [];
    return this.transaction(async session => {
      const tripIds = await this.db.models.members.distinct("tripId", { userId }).session(session);
      const result: SyncedMemberTrip[] = [];
      for (const tripId of tripIds.sort()) {
        const revision = await this.bump(tripId, session);
        await this.db.models.members.updateMany({ tripId, userId }, { $set: { ...(profile.name === undefined ? {} : { name: profile.name, shortName: memberShortName(profile.name), initials: memberInitials(profile.name) }), ...(profile.image === undefined ? {} : { image: profile.image }) } }, { session, runValidators: true });
        result.push({ tripId, revision });
      }
      return result;
    });
  }
  async rename(id: string, title: string) { await this.updateBase(id, { title }); }
  async clearAgentSeedPending(id: string) { await this.updateBase(id, { agentSeedPending: false }); }
  async updateIntake(id: string, intake: TripIntake | null) { await this.updateBase(id, { intake }); }
  private async updateBase(id: string, fields: Partial<Pick<TripSnapshot, "title" | "intake" | "agentSeedPending">>) {
    const result = await this.db.models.trips.updateOne({ id }, { $set: fields, $inc: { version: 1 } }, { session: this.session, runValidators: true });
    if (!result.matchedCount) throw conflict();
  }
  async addDay(tripId: string, day: DaySnapshot) {
    await this.transaction(async session => {
      await this.bump(tripId, session);
      await this.db.models.days.updateOne({ tripId, number: day.number }, { $setOnInsert: day }, { session, upsert: true, runValidators: true });
    });
  }
  async updateDay(tripId: string, day: DaySnapshot) {
    await this.transaction(async session => {
      await this.bump(tripId, session);
      await this.db.models.days.updateOne({ tripId, number: day.number }, { $set: day }, { session, runValidators: true });
    });
  }
  async reorderDays(trip: Trip, expectedVersion: number) {
    await this.transaction(async session => {
      const s = trip.toSnapshot();
      await this.bump(s.id, session, expectedVersion);
      await this.db.models.days.deleteMany({ tripId: s.id }, { session });
      if (s.days.length > 0) await this.db.models.days.insertMany(s.days.map(day => ({ ...day, tripId: s.id })), { session });
      await this.writeStops(s, session);
    });
  }
  async deleteDay(trip: Trip, expectedVersion: number) { await this.reorderDays(trip, expectedVersion); }
  async save(trip: Trip, expectedVersion: number) {
    await this.transaction(async session => {
      const s = trip.toSnapshot();
      await this.bump(s.id, session, expectedVersion);
      await this.writeStops(s, session);
      await this.writeExpenses(s, session);
    });
  }
  async mutateExpense(tripId: string, mutate: (trip: Trip) => void): Promise<Trip> {
    return this.transaction(async session => {
      const trip = await new MongoTripRepository(this.db, session).findById(tripId);
      if (!trip) throw new DomainError("trip_not_found", "Trip not found");
      const version = trip.toSnapshot().version;
      mutate(trip);
      if (trip.toSnapshot().version !== version) {
        await this.bump(tripId, session, version);
        await this.writeExpenses(trip.toSnapshot(), session);
      }
      return trip;
    });
  }
  async removeStops(tripId: string, ids: string[], session: ClientSession) {
    if (ids.length === 0) return;
    const m = this.db.models;
    await m.reservations.updateMany({ tripId, stopId: { $in: ids } }, { $set: { stopId: null } }, { session, runValidators: true });
    await m.votes.deleteMany({ tripId, stopId: { $in: ids } }, { session });
    await m.comments.deleteMany({ tripId, stopId: { $in: ids } }, { session });
    await m.stops.deleteMany({ tripId, id: { $in: ids } }, { session });
  }
  private async writeStops(s: TripSnapshot, session: ClientSession) {
    const m = this.db.models;
    const dayNumbers = new Set(s.days.map(day => day.number));
    for (const stop of s.stops) {
      if (!dayNumbers.has(stop.day)) throw new DomainError("invalid_day", "Stop day does not exist");
    }
    const stopIds = s.stops.map(stop => stop.id);
    const removed = await m.stops.find({ tripId: s.id, id: { $nin: stopIds } }, { _id: 0, id: 1 }).session(session).lean();
    if (removed.length > 0) await this.removeStops(s.id, removed.map(stop => stop.id), session);
    if (s.stops.length === 0) return;
    const stopOps = s.stops.map(stopData => {
      const { votes, comments, ...stop } = stopData;
      void votes;
      void comments;
      return {
        updateOne: {
          filter: { id: stop.id, tripId: s.id },
          update: { $set: stop, $setOnInsert: { _id: crypto.randomUUID() } },
          upsert: true,
        },
      };
    });
    await m.stops.bulkWrite(stopOps, { session, ordered: true, strict: "throw", throwOnValidationError: true });
    await m.votes.deleteMany({ tripId: s.id, stopId: { $in: stopIds } }, { session });
    await m.comments.deleteMany({ tripId: s.id, stopId: { $in: stopIds } }, { session });
    const voteDocs = s.stops.flatMap(stop => stop.votes.map(memberId => ({ tripId: s.id, stopId: stop.id, memberId })));
    if (voteDocs.length > 0) await m.votes.insertMany(voteDocs, { session });
    const commentDocs = s.stops.flatMap(stop => stop.comments.map((comment, order) => ({ ...comment, tripId: s.id, stopId: stop.id, order })));
    if (commentDocs.length > 0) await m.comments.insertMany(commentDocs, { session });
  }
  private async writeExpenses(s: TripSnapshot, session: ClientSession) {
    for (const { amount, ...expense } of s.expenses) {
      if (![expense.payer, ...expense.participants].every(id => s.members.some(m => m.id === id))) throw new DomainError("invalid_participants", "Expense member does not exist");
      const currency = expense.currency || s.currency;
      const amountMinor = expenseMinor(amount, currency);
      const allocations = expense.allocations ? expenseAllocations(amount, currency, expense.participants, expense.allocations) : undefined;
      await this.db.models.expenses.updateOne({ id: expense.id, tripId: s.id }, {
        $set: { ...expense, allocations, amountMinor, scale: expenseScale(currency) },
        ...(allocations === undefined ? { $unset: { allocations: 1 } } : {}),
      }, { session, upsert: true, runValidators: true });
    }
  }
}
