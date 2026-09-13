# Security Policy — CapeWise Urban Property Intelligence

## Supported Versions

CapeWise actively supports and provides security fixes for the latest release on the primary development branch.

| Branch / Version | Supported          |
| ---------------- | ------------------ |
| `master` (HEAD)  | :white_check_mark: |
| legacy tags      | :x:                |

## Reporting a Vulnerability

We take the security of the CapeWise spatial platform and user property data seriously.

If you discover a security vulnerability, please do **NOT** open a public issue. Instead, report it privately:

1. **Email**: Contact the security team or platform maintainers privately.
2. **Details to Include**:
   - Description of the vulnerability and potential impact
   - Step-by-step reproduction instructions or proof of concept
   - Affected endpoints, modules, or dependencies
   - Proposed remediations if available
3. **Response Timeline**:
   - Initial acknowledgment within 48 hours
   - Status update and remediation timeline within 5 business days
   - Coordinated public disclosure following patch deployment

## Security Standards & Invariants

* **Credential Protection**: Hardcoded credentials and private keys are strictly forbidden in source repositories. All secrets must be injected at runtime via environment variables or secret managers.
* **Spatial Data Invariants**: All spatial boundary inputs conform to EPSG:4326 with strict range and coordinate validation before processing.
* **Dependency Auditing**: Dependencies are continuously scanned via automated Dependabot and CodeQL static analysis.
