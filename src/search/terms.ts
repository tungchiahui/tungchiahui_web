// Only fixed syntax or bounded ASCII identifiers can enter the SQL regex.
export function technicalTerm(query: string) {
  const term = /^ros$/iu.test(query)
    ? 'ros( ?[12])?'
    : /^ros ?[12]$/iu.test(query)
      ? 'ros ?' + query.slice(-1)
      : query.toLowerCase() === 'c++'
        ? 'c[+][+]'
        : /^[a-zA-Z][a-zA-Z0-9]{1,15}$/u.test(query)
          ? query
          : null
  return term === null ? null : '(^|[^a-zA-Z0-9])' + term + '([^a-zA-Z0-9]|$)'
}

export function termIndex(value: string, query: string) {
  const pattern = technicalTerm(query)
  if (pattern) {
    const match = new RegExp(pattern, 'iu').exec(value)
    if (match) return match.index + (match[1]?.length ?? 0)
  }
  return value.toLowerCase().indexOf(query.toLowerCase())
}
