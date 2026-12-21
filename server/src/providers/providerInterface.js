/**
 * Base contract for modular news provider adapters.
 */
export class NewsProviderInterface {
  constructor(meta) {
    this.providerId = meta.providerId;
    this.name = meta.name;
    this.kind = meta.kind;
    this.docsUrl = meta.docsUrl || '';
    this.dailyLimit = meta.dailyLimit || 0;
    this.supportsHistorical = Boolean(meta.supportsHistorical);
    this.archiveStartDate = meta.archiveStartDate || null;
    this.supportsEventSearch = Boolean(meta.supportsEventSearch);
    this.notes = meta.notes || '';
  }

  isConfigured() {
    return false;
  }

  // eslint-disable-next-line no-unused-vars
  async fetchArticles(params) {
    throw new Error(`${this.name}: fetchArticles() not implemented`);
  }

  // eslint-disable-next-line no-unused-vars
  async fetchEvents(params) {
    return [];
  }
}
