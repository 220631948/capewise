/**
 * ============================================================
 * FILE: src/components/ui/index.ts
 * PURPOSE:
 *   Barrel re-export module that aggregates every UI component from
 *   this directory into a single public import surface.
 *
 * RESPONSIBILITIES:
 *   - Re-export all UI components/subcomponents by name
 *
 * ARCHITECTURE ROLE:
 *   Central import hub for src/components/ui consumers; avoids deep
 *   relative imports elsewhere in the app.
 *
 * KEY ELEMENTS:
 *   - Named re-exports for every component in this folder
 *
 * DEPENDENCIES:
 *   - All sibling .tsx modules in src/components/ui
 *
 * DATA FLOW:
 *   Input:
 *     Named import requests
 *   Output:
 *     Re-exports the requested component from its source module (passthrough)
 *
 * CHANGE NOTES:
 *   - Keep sorted/grouped by source module for readability
 *   - 2026-09-07 perf: Removed heavy 3D landing module (WebGLBackground) from the barrel
 *     to prevent transitive evaluation in /app/map.
 *   - 2026-09-08 perf: Removed DataStatusBanner and ConnectionDashboard from the barrel
 *     to prevent transitive import of ALL_SOURCES and connection contexts into UI primitives.
 *   - 2026-10-13 (S3): added IconButton. Also recorded the previously undocumented
 *     direct-import-only modules so the barrel matches disk by intent, not by accident:
 *     select.tsx, ConfidenceBadge.tsx, WebGLBackground.tsx, DataStatusBanner.tsx,
 *     ConnectionDashboard.tsx.
 *   - 2026-12-24: Deleted zero-caller primitives (MapFlythrough, ObservedChartContainer,
 *     ScrollScene, progress) from disk and removed their notes from this barrel.
 *   - 2026-12-27: Added StatusBadge and InlineLink accessibility primitives.
 *   - 2026-12-28: Added DataGrid keyboard-navigable ARIA grid primitives and hook.
 *
 * AI AGENT NOTES:
 *   - Add standard UI components here; heavy 3D modules and source-connected widgets (DataStatusBanner, ConnectionDashboard) must be imported directly
 *   - If a module is intentionally NOT re-exported, list it in the CHANGE NOTES above —
 *     an undocumented gap between disk and barrel is how drift starts.
 * ============================================================
 */
export { SkeletonBlock } from './SkeletonBlock';
export { ActionItemContext, formatItemActionLabel, type ActionItemContextProps } from './ActionItemContext';
export { Button } from './Button';
export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent } from './Card';
export { Input } from './Input';
export { Dialog, DialogTrigger, DialogPortal, DialogClose, DialogOverlay, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription } from './Dialog';
export { ErrorState } from './ErrorState';
export { InlineAlert, type InlineAlertProps, type InlineAlertVariant } from './InlineAlert';
export { InlineLink, type InlineLinkProps, type InlineLinkTone } from './InlineLink';
export {
  HeadingLevelContext,
  HeadingSection,
  SectionHeading,
  useHeadingLevel,
  clampHeadingLevel,
  type HeadingLevel,
  type HeadingSectionProps,
  type SectionHeadingProps,
} from './SectionHeading';
export { CollectionStateView } from './CollectionStateView';
export { Badge, type BadgeProps } from './Badge';
export {
  StatusBadge,
  type StatusBadgeProps,
  type StatusBadgeState,
  type StatusBadgeSize,
  type StatusBadgeAppearance,
} from './StatusBadge';
export { Skeleton } from './Skeleton';
export { ProvenanceCard } from './ProvenanceCard';
export { EmptyState } from './EmptyState';
export { Tabs, TabsList, TabsTrigger, TabsContent } from './Tabs';
export {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
  NonModalDrawer,
  NonModalDrawerTitle,
  NonModalDrawerDescription,
  NonModalDrawerClose,
  type NonModalDrawerProps,
} from './Sheet';
export { Drawer, DrawerTrigger, DrawerClose, DrawerPortal, DrawerOverlay, DrawerContent, DrawerHeader, DrawerFooter, DrawerTitle, DrawerDescription } from './Drawer';
export { SourceBadge } from './SourceBadge';
export { AnimatedSection } from './AnimatedSection';
export { FloatingElement } from './FloatingElement';
export { DataFreshnessPill } from './DataFreshnessPill';
export { DepthCard } from './DepthCard';
export { TiltCard } from './TiltCard';
export { Textarea } from './Textarea';
export { PermissionToggle } from './PermissionToggle';
export { AlertDialog, AlertDialogTrigger, AlertDialogPortal, AlertDialogOverlay, AlertDialogContent, AlertDialogHeader, AlertDialogFooter, AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel } from './AlertDialog';
export { ConfirmDialog } from './ConfirmDialog';
export { Label } from './Label';
export { Separator } from './Separator';
export { Switch } from './Switch';
export { Checkbox } from './Checkbox';
export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from './Tooltip';
export { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuCheckboxItem, DropdownMenuRadioItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuGroup, DropdownMenuPortal, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuRadioGroup } from './DropdownMenu';
export { Spinner } from './Spinner';
export { IconButton } from './IconButton';
export { ReorderControls } from './ReorderControls';
export type { ReorderControlsProps, ReorderOrientation, ReorderDensity, ReorderDisplayMode } from './ReorderControls';
export { AccessibleResizeHandle, ResizePresetMenu } from './AccessibleResizeHandle';
export type { AccessibleResizeHandleProps, ResizePresetMenuProps, ResizePresetOption } from './AccessibleResizeHandle';
export { AccessibleChartContainer } from './AccessibleChartContainer';
export type { AccessibleChartContainerProps, AccessibleChartTableData } from './AccessibleChartContainer';
export { Breadcrumb, BreadcrumbList, BreadcrumbItem, BreadcrumbLink, BreadcrumbPage, BreadcrumbSeparator, BreadcrumbEllipsis } from './Breadcrumb';
export { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell, TableCaption } from './Table';
export {
  DataGrid,
  DataGridRowGroup,
  DataGridRow,
  DataGridColumnHeader,
  DataGridCell,
  useDataGrid,
  useDataGridContext,
  useDataGridRowContext,
  type GridCoordinate,
  type DataGridSelectionEvent,
  type DataGridRangeSelectEvent,
  type UseDataGridOptions,
  type DataGridController,
  type DataGridProps,
  type DataGridRowGroupProps,
  type DataGridRowProps,
  type DataGridColumnHeaderProps,
  type DataGridCellProps,
} from './DataGrid';
export { Toast, ToastProvider, ToastViewport, ToastTitle, ToastDescription, ToastClose, ToastAction, toastIconMap } from './Toast';
export { Toaster } from './Toaster';
export { useToast, toast } from './useToast';
export {
  ViewportHudShell,
  ViewportHudSlot,
  ViewportHudBottomSheet,
  type HudCornerZone,
  type HudSlotZone,
  type ViewportHudShellProps,
  type ViewportHudSlotProps,
  type ViewportHudBottomSheetProps,
} from './ViewportHudShell';
