# Changed Files Ledger

1.  - Removed unconditional syncConfigToFirestore() write from constructor.
2.  - Initialized lastSavedStateRef on mount.
3.  - Code split drawers/modals with React.lazy/Suspense; added opacity slider accessibility labels; updated doc header.
4.  - Added explicit sr-only label and aria attributes.
5.  - Added explicit sr-only label, id, and aria attributes.
6.  - Added explicit sr-only label and id.
7.  - Added explicit labels to search input, file upload, and opacity sliders.
8.  - Added explicit label and id to opacity slider.
9.  - Gated heavy polling & RAF loops behind isOpen; updated doc header.
10.  - Removed mock interval writes to localStorage.
11.  - Added 3s timeout protection to network probes; updated doc header.
