import type { ProjectIndexSet } from './project-index-set.js'
import { searchText, type SearchQuery } from './search-query.js'

const MAX_QUERIES = 4
const MAX_QUERY_BYTES = 1024 * 1024

class SearchMisses {
  private readonly versions = new Map<string, string>()
  private bytes = 0

  has(path: string, version: string | undefined): boolean {
    return version !== undefined && this.versions.get(path) === version
  }

  remember(path: string, version: string): void {
    const before = this.versions.get(path)
    const extra = (version.length - (before?.length ?? 0)) * 2 + (before === undefined ? 128 + path.length * 2 : 0)
    if (this.bytes + extra > MAX_QUERY_BYTES) return
    this.versions.set(path, version)
    this.bytes += extra
  }
}

const recent = new WeakMap<ProjectIndexSet, Map<string, SearchMisses>>()

export function searchMisses(index: ProjectIndexSet, query: SearchQuery): SearchMisses {
  const key = JSON.stringify([searchText(query.search), query.caseSensitive, !!query.regexp, !!query.wholeWord])
  const queries = recent.get(index) ?? new Map<string, SearchMisses>()
  const misses = queries.get(key) ?? new SearchMisses()
  queries.delete(key)
  queries.set(key, misses)
  if (queries.size > MAX_QUERIES) queries.delete(queries.keys().next().value!)
  recent.set(index, queries)
  return misses
}
