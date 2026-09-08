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
 *   - 2026-09-07 perf: Removed heavy 3D landing modules (ScrollScene, MapFlythrough,
 *     WebGLBackground) from the barrel to prevent transitive evaluation in /app/map.
 *   - 2026-09-08 perf: Removed DataStatusBanner and ConnectionDashboard from the barrel
 *     to prevent transitive import of ALL_SOURCES and connection contexts into UI primitives.
 *
 * AI AGENT NOTES:
 *   - Add standard UI components here; heavy 3D modules and source-connected widgets (DataStatusBanner, ConnectionDashboard) must be imported directly
 * ============================================================
 */
export { SkeletonBlock } from './SkeletonBlock';
export { Button } from './Button';
export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent } from './Card';
export { Input } from './Input';
export { Dialog, DialogTrigger, DialogPortal, DialogClose, DialogOverlay, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription } from './Dialog';
export { ErrorState } from './ErrorState';
export { Badge } from './Badge';
export { Skeleton } from './Skeleton';
export { ProvenanceCard } from './ProvenanceCard';
export { EmptyState } from './EmptyState';
export { Tabs, TabsList, TabsTrigger, TabsContent } from './Tabs';
export { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter, SheetClose } from './Sheet';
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
export { Breadcrumb, BreadcrumbList, BreadcrumbItem, BreadcrumbLink, BreadcrumbPage, BreadcrumbSeparator, BreadcrumbEllipsis } from './Breadcrumb';
export { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell, TableCaption } from './Table';
export { Toast, ToastProvider, ToastViewport, ToastTitle, ToastDescription, ToastClose, ToastAction, toastIconMap } from './Toast';
export { Toaster } from './Toaster';
export { useToast, toast } from './useToast';
