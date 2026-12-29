#!/bin/bash
# security-checklist.sh - Generate a security review checklist
# Usage: ./security-checklist.sh [--output checklist.md]

set -euo pipefail

OUTPUT="${1:-}"

emit_checklist() {
  cat << 'CHECKLIST'
# Security Review Checklist

## Authentication & Authorization
- [ ] All endpoints require authentication
- [ ] Role-based access control implemented
- [ ] Session management is secure

## Input Validation
- [ ] All user inputs are validated
- [ ] SQL injection prevention
- [ ] XSS prevention

## Data Protection
- [ ] Sensitive data encrypted at rest
- [ ] Sensitive data encrypted in transit
- [ ] PII handling compliant

## TODO: Add domain-specific security checks
CHECKLIST
}

if [ -n "$OUTPUT" ]; then
  emit_checklist > "$OUTPUT"
  echo "Checklist generated: $OUTPUT" >&2
else
  emit_checklist
  echo "Checklist generated: /dev/stdout" >&2
fi
