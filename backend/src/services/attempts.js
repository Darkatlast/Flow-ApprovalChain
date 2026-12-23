const WINDOW_MS = 15 * 60_000;

/** Counts failures per key over a sliding 15 minutes. */
export class Attempts {
  constructor({ db }) {
    this.collection = db.main.collection('attempts');
  }

  async count(key) {
    const entry = await this.collection.findOne({ _id: key, expiresAt: { $gt: new Date() } });
    return entry?.count ?? 0;
  }

  /** Record a failure and return how many there now are. */
  async fail(key) {
    const now = new Date();
    await this.collection.deleteOne({ _id: key, expiresAt: { $lte: now } });
    const { count } = await this.collection.findOneAndUpdate(
      { _id: key },
      { $inc: { count: 1 }, $set: { expiresAt: new Date(now.getTime() + WINDOW_MS) } },
      { upsert: true, returnDocument: 'after' },
    );
    return count;
  }

  clear(key) {
    return this.collection.deleteOne({ _id: key });
  }
}
