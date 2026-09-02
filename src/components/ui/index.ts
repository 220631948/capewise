/**
 * ============================================================
 * FILE: src/components/ui/index.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *
 * AI AGENT NOTES:
 *   - Add any new UI component here so it is available app-wide
 * ============================================================
 */
export { ScrollScene, SceneSection } from './ScrollScene';
export { MapFlythrough } from './MapFlythrough';
export { SkeletonBlock } from './SkeletonBlock';
export { WebGLBackground } from './WebGLBackground';
export { Button } from './Button';
export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent } from './Card';
export { Input } from './Input';
export { Dialog, DialogTrigger, DialogPortal, DialogClose, DialogOverlay, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription } from './Dialog';
export { ErrorState } from './ErrorState';
export { Badge } from './Badge';
export { Skeleton } from './Skeleton';
export { DataStatusBanner } from './DataStatusBanner';
export { ProvenanceCard } from './ProvenanceCard';
export { EmptyState } from './EmptyState';
export { Tabs, TabsList, TabsTrigger, TabsContent } from './Tabs';
export { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter, SheetClose } from './Sheet';
export { Drawer, DrawerTrigger, DrawerClose, DrawerPortal, DrawerOverlay, DrawerContent, DrawerHeader, DrawerFooter, DrawerTitle, DrawerDescription } from './Drawer';
export { SourceBadge } from './SourceBadge';
export { AnimatedSection } from './AnimatedSection';
export { FloatingElement } from './FloatingElement';
export { ConnectionDashboard } from './ConnectionDashboard';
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
