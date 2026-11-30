import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Calendar,
  Clock,
  Truck,
  User,
  Phone,
  FileText,
  Search,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  XCircle,
  X,
  Building,
  ArrowRight,
  CalendarCheck,
  CalendarX,
  Check,
  RotateCcw,
  Globe,
  Warehouse as WarehouseIcon,
  History,
  CreditCard,
  Copy,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import {
  dispatcherDashboardService,
  isInsideLockWindow,
  removeSlotFromGroups,
  validateBookingInput,
} from '../services/dispatcherDashboard.service';
import { getApiErrorMessage, isRequestCanceled, isSlotConflictError } from '../services/errors';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useNow } from '../hooks/useNow';
import { BookingAuditLogModal } from '../components/BookingAuditLogModal';
import { BookingStatusBadge } from '../components/BookingStatusBadge';
import type { Warehouse, Dock, AvailableDockSlots, AvailableSlot } from '../types/warehouse.types';
import type { Booking, CreateBookingRequest } from '../types/booking.types';
import { filterBookings } from '../utils/bookingFilters';
import { BOOKING_STATUS_FILTERS } from '../utils/bookingStatus';
import {
  formatDateInTimezone,
  formatDateTime,
  formatSlotWindow,
  getMaxAdvanceDateString,
  getTodayDateString,
} from '../utils/formatters';
import { getBookingWarehouseTimezone } from '../utils/timezones';
import { paymentApi } from '../api/payment.api';
import { formatMoney } from '../utils/money';

interface SelectedSlotInfo {
  warehouseId: number;
  warehouseName: string;
  warehouseTimezone?: string;
  slotDate?: string;
  dockId: number;
  dockName: string;
  slotStartTime: string;
  slotEndTime: string;
  localStartTime?: string;
  localEndTime?: string;
  slotPriceCents?: number;
  currency?: string;
}

export const DispatcherDashboard: React.FC = () => {
  // ---------------------------------------------------------------------------
  // Global Data States
  // ---------------------------------------------------------------------------
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);

  // Loading States
  const [isLoadingInitial, setIsLoadingInitial] = useState<boolean>(true);
  const [isLoadingBookings, setIsLoadingBookings] = useState<boolean>(false);
  const [isSearchingSlots, setIsSearchingSlots] = useState<boolean>(false);
  const [isSubmittingBooking, setIsSubmittingBooking] = useState<boolean>(false);
  const [payingBookingId, setPayingBookingId] = useState<number | null>(null);

  // Global Feedback Banners
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Slot Search & Filter State
  // ---------------------------------------------------------------------------
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>('');
  const [targetDate, setTargetDate] = useState<string>(() => getTodayDateString());
  const [selectedDockId, setSelectedDockId] = useState<string>('ALL');

  // Available Slots State
  const [searchedSlots, setSearchedSlots] = useState<AvailableDockSlots[] | null>(null);
  const [hasSearchedSlots, setHasSearchedSlots] = useState<boolean>(false);
  // Date the currently displayed results were fetched for (kept separate from
  // the form input so editing the date does not relabel stale results).
  const [searchedDate, setSearchedDate] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Booking Creation Modal State
  // ---------------------------------------------------------------------------
  const [isBookingModalOpen, setIsBookingModalOpen] = useState<boolean>(false);
  const [selectedSlotForBooking, setSelectedSlotForBooking] = useState<SelectedSlotInfo | null>(
    null,
  );
  const [bookingFormData, setBookingFormData] = useState<{
    truckPlate: string;
    driverName: string;
    driverPhone: string;
    cargoNote: string;
  }>({
    truckPlate: '',
    driverName: '',
    driverPhone: '',
    cargoNote: '',
  });
  const [bookingModalError, setBookingModalError] = useState<string | null>(null);

  // ---------------------------------------------------------------------------
  // Reschedule Modal State
  // ---------------------------------------------------------------------------
  const [isRescheduleModalOpen, setIsRescheduleModalOpen] = useState<boolean>(false);
  const [bookingToReschedule, setBookingToReschedule] = useState<Booking | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState<string>(() => getTodayDateString());
  const [rescheduleSlots, setRescheduleSlots] = useState<AvailableDockSlots[] | null>(null);
  const [isLoadingRescheduleSlots, setIsLoadingRescheduleSlots] = useState<boolean>(false);
  const [selectedRescheduleSlot, setSelectedRescheduleSlot] = useState<{
    dockId: number;
    dockName: string;
    slotStartTime: string;
    slotEndTime: string;
    localStartTime?: string;
    localEndTime?: string;
  } | null>(null);
  const [rescheduleReason, setRescheduleReason] = useState<string>('');
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [isSubmittingReschedule, setIsSubmittingReschedule] = useState<boolean>(false);

  // ---------------------------------------------------------------------------
  // Cancel Modal State
  // ---------------------------------------------------------------------------
  const [isCancelModalOpen, setIsCancelModalOpen] = useState<boolean>(false);
  const [bookingToCancel, setBookingToCancel] = useState<Booking | null>(null);
  const [cancelReason, setCancelReason] = useState<string>('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [isSubmittingCancel, setIsSubmittingCancel] = useState<boolean>(false);
  const [copiedCard, setCopiedCard] = useState<boolean>(false);

  const copyCardNumber = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCard(true);
      setTimeout(() => setCopiedCard(false), 2000);
    } catch {
      // Fallback
    }
  };

  const now = useNow();
  const slotSearchRequestRef = useRef<AbortController | null>(null);
  const rescheduleRequestRef = useRef<AbortController | null>(null);
  const rescheduleDebounceRef = useRef<number | null>(null);

  const bookingDialogRef = useDialogA11y<HTMLDivElement>({
    isOpen: isBookingModalOpen,
    onClose: () => setIsBookingModalOpen(false),
    closeOnEscape: !isSubmittingBooking,
  });
  const rescheduleDialogRef = useDialogA11y<HTMLDivElement>({
    isOpen: isRescheduleModalOpen,
    onClose: () => setIsRescheduleModalOpen(false),
    closeOnEscape: !isSubmittingReschedule,
  });
  const cancelDialogRef = useDialogA11y<HTMLDivElement>({
    isOpen: isCancelModalOpen,
    onClose: () => setIsCancelModalOpen(false),
    closeOnEscape: !isSubmittingCancel,
  });

  // ---------------------------------------------------------------------------
  // Audit Log Modal State
  // ---------------------------------------------------------------------------
  const [selectedBookingForAudit, setSelectedBookingForAudit] = useState<Booking | null>(null);
  const [isAuditModalOpen, setIsAuditModalOpen] = useState<boolean>(false);

  const handleOpenAuditModal = (booking: Booking) => {
    setSelectedBookingForAudit(booking);
    setIsAuditModalOpen(true);
  };

  // ---------------------------------------------------------------------------
  // Bookings Table Filters & Search
  // ---------------------------------------------------------------------------
  const [bookingSearchQuery, setBookingSearchQuery] = useState<string>('');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>('ALL');

  // ---------------------------------------------------------------------------
  // Fetch Initial Data (Warehouses and Carrier Bookings)
  // ---------------------------------------------------------------------------
  const fetchBookings = useCallback(async (signal?: AbortSignal) => {
    setIsLoadingBookings(true);
    try {
      const nextBookings = await dispatcherDashboardService.fetchBookings(signal);
      if (!signal?.aborted) setBookings(nextBookings);
    } catch (err: unknown) {
      if (!signal?.aborted && !isRequestCanceled(err)) {
        setErrorMessage(getApiErrorMessage(err, 'Failed to fetch carrier bookings.'));
      }
    } finally {
      if (!signal?.aborted) setIsLoadingBookings(false);
    }
  }, []);

  const fetchInitialData = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await dispatcherDashboardService.loadDashboardData(signal);
      if (signal?.aborted) return;

      setBookings(data.bookings);
      setWarehouses(data.warehouses);

      const firstWarehouse = data.warehouses[0];
      if (firstWarehouse) {
        setSelectedWarehouseId(String(firstWarehouse.id));
        const warehouseToday = getTodayDateString(firstWarehouse.timezone);
        setTargetDate((prev) => (prev < warehouseToday ? warehouseToday : prev));
      }

      if (data.errorMessage) {
        setErrorMessage(data.errorMessage);
      }
    } catch (err: unknown) {
      if (!signal?.aborted && !isRequestCanceled(err)) {
        setErrorMessage(
          getApiErrorMessage(err, 'Failed to load dispatcher dashboard data. Please try again.'),
        );
      }
    } finally {
      if (!signal?.aborted) setIsLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchInitialData(controller.signal);
    return () => controller.abort();
  }, [fetchInitialData]);

  useEffect(() => {
    return () => {
      slotSearchRequestRef.current?.abort();
      rescheduleRequestRef.current?.abort();
      if (rescheduleDebounceRef.current !== null) {
        window.clearTimeout(rescheduleDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isRescheduleModalOpen) {
      if (rescheduleDebounceRef.current !== null) {
        window.clearTimeout(rescheduleDebounceRef.current);
        rescheduleDebounceRef.current = null;
      }
      rescheduleRequestRef.current?.abort();
    }
  }, [isRescheduleModalOpen]);

  const selectedWarehouse = useMemo<Warehouse | undefined>(() => {
    if (!selectedWarehouseId) return undefined;
    return warehouses.find((w) => w.id === Number(selectedWarehouseId));
  }, [warehouses, selectedWarehouseId]);

  // Available docks for currently selected warehouse
  const currentWarehouseDocks = useMemo<Dock[]>(() => {
    return selectedWarehouse?.docks || [];
  }, [selectedWarehouse]);

  // Browser Local Timezone
  const browserTimezone = useMemo<string>(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
      const offsetMinutes = -new Date(now).getTimezoneOffset();
      const sign = offsetMinutes >= 0 ? '+' : '-';
      const absMinutes = Math.abs(offsetMinutes);
      const hours = String(Math.floor(absMinutes / 60)).padStart(2, '0');
      const mins = String(absMinutes % 60).padStart(2, '0');
      return `${tz} (UTC${sign}${hours}:${mins})`;
    } catch {
      return 'UTC';
    }
  }, [now]);

  // Format IANA timezone string with UTC offset
  const formatTimezoneLabel = useCallback(
    (tz?: string): string => {
      if (!tz) return 'UTC';
      try {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          timeZoneName: 'shortOffset',
        }).formatToParts(new Date(now));
        const offsetPart = parts.find((p) => p.type === 'timeZoneName')?.value;
        if (offsetPart && offsetPart !== tz) {
          return `${tz} (${offsetPart.replace('GMT', 'UTC')})`;
        }
        return tz;
      } catch {
        return tz;
      }
    },
    [now],
  );

  // ---------------------------------------------------------------------------
  // Slot Search Handlers
  // ---------------------------------------------------------------------------
  const handleSearchSlots = async (e?: React.FormEvent, options?: { preserveError?: boolean }) => {
    if (e) e.preventDefault();
    if (!selectedWarehouseId) {
      setErrorMessage('Please select a target warehouse.');
      return;
    }
    if (!targetDate) {
      setErrorMessage('Please select a target date.');
      return;
    }

    slotSearchRequestRef.current?.abort();
    const controller = new AbortController();
    slotSearchRequestRef.current = controller;

    setIsSearchingSlots(true);
    if (!options?.preserveError) {
      setErrorMessage(null);
      setSearchedSlots(null);
    }
    setHasSearchedSlots(true);
    setSearchedDate(targetDate);

    try {
      const warehouseIdNum = Number(selectedWarehouseId);
      const dockIdFilter = selectedDockId !== 'ALL' ? Number(selectedDockId) : undefined;

      const normalized = await dispatcherDashboardService.searchAvailableSlots(
        warehouseIdNum,
        targetDate,
        dockIdFilter,
        controller.signal,
      );
      if (!controller.signal.aborted) {
        setSearchedSlots(normalized);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || isRequestCanceled(err)) return;
      if (!options?.preserveError) {
        setErrorMessage(getApiErrorMessage(err, 'Failed to search available slots.'));
        setSearchedSlots([]);
      }
    } finally {
      if (slotSearchRequestRef.current === controller) {
        setIsSearchingSlots(false);
      }
    }
  };

  const handleWarehouseChange = (warehouseId: string) => {
    setSelectedWarehouseId(warehouseId);
    setSelectedDockId('ALL');

    const warehouse = warehouses.find((item) => item.id === Number(warehouseId));
    if (warehouse?.timezone) {
      const warehouseToday = getTodayDateString(warehouse.timezone);
      setTargetDate((prev) => (prev < warehouseToday ? warehouseToday : prev));
    }
  };

  // ---------------------------------------------------------------------------
  // Booking Creation Handlers
  // ---------------------------------------------------------------------------
  const handleOpenBookingModal = (dock: { id: number; name: string }, slot: AvailableSlot) => {
    const wh = warehouses.find((w) => w.id === Number(selectedWarehouseId));
    setSelectedSlotForBooking({
      warehouseId: wh?.id || Number(selectedWarehouseId),
      warehouseName: wh?.name || 'Selected Warehouse',
      warehouseTimezone: wh?.timezone,
      slotDate: searchedDate || targetDate,
      dockId: dock.id,
      dockName: dock.name,
      slotStartTime: slot.slotStartTime,
      slotEndTime: slot.slotEndTime,
      localStartTime: slot.localStartTime,
      localEndTime: slot.localEndTime,
      slotPriceCents: wh?.slotPriceCents,
      currency: wh?.currency,
    });
    setBookingFormData({
      truckPlate: '',
      driverName: '',
      driverPhone: '',
      cargoNote: '',
    });
    setBookingModalError(null);
    setIsBookingModalOpen(true);
  };

  const handleCreateBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlotForBooking) return;

    setBookingModalError(null);

    const { truckPlate, driverName, driverPhone, cargoNote } = bookingFormData;

    const validationError = validateBookingInput({
      truckPlate,
      driverName,
      driverPhone,
    });
    if (validationError) {
      setBookingModalError(validationError);
      return;
    }

    setIsSubmittingBooking(true);

    try {
      const payload: CreateBookingRequest = {
        dockId: selectedSlotForBooking.dockId,
        slotStartTime: selectedSlotForBooking.slotStartTime,
        slotEndTime: selectedSlotForBooking.slotEndTime,
        truckPlate: truckPlate.trim(),
        driverName: driverName.trim(),
        driverPhone: driverPhone.trim(),
        cargoNote: cargoNote.trim() || undefined,
      };

      const createdBooking = await dispatcherDashboardService.createBooking(payload);

      // The slot is held as PENDING_PAYMENT until Stripe confirms payment.
      // Hosted Checkout is a full-page redirect, so do not mutate the local
      // list first: the page is about to leave this document.
      if (createdBooking.checkout?.url) {
        window.location.assign(createdBooking.checkout.url);
        return;
      }

      // Payments disabled (local/test mode): preserve the confirmed-booking UI.
      setBookings((prev) => [createdBooking, ...prev]);
      setSearchedSlots((prev) =>
        removeSlotFromGroups(
          prev,
          selectedSlotForBooking.dockId,
          selectedSlotForBooking.slotStartTime,
        ),
      );

      setIsBookingModalOpen(false);
      setSuccessBanner(
        `Booking #${createdBooking.id} created successfully for ${selectedSlotForBooking.dockName} (${truckPlate.trim()})!`,
      );
    } catch (err: unknown) {
      if (isSlotConflictError(err)) {
        const slotWindowLabel = formatSlotWindow(
          selectedSlotForBooking,
          selectedSlotForBooking.warehouseTimezone,
        );
        const clearConflictMessage = `The selected slot (${slotWindowLabel} on ${selectedSlotForBooking.dockName}) was just booked by another carrier while you were viewing it. Available slots have been updated — please select another open slot.`;

        // Immediately remove the taken slot from current view
        setSearchedSlots((prev) =>
          removeSlotFromGroups(
            prev,
            selectedSlotForBooking.dockId,
            selectedSlotForBooking.slotStartTime,
          ),
        );

        setBookingModalError(clearConflictMessage);
        setErrorMessage(clearConflictMessage);
        setIsBookingModalOpen(false);

        // Fetch fresh updated slots from backend while preserving the clear alert message
        await handleSearchSlots(undefined, { preserveError: true });
      } else {
        setBookingModalError(getApiErrorMessage(err, 'Failed to create booking.'));
      }
    } finally {
      setIsSubmittingBooking(false);
    }
  };

  const handlePayNow = async (booking: Booking) => {
    setPayingBookingId(booking.id);
    setErrorMessage(null);
    try {
      const response = await paymentApi.createCheckout(booking.id);
      window.location.assign(response.data.url);
    } catch (err: unknown) {
      setErrorMessage(getApiErrorMessage(err, 'Could not start the payment. Please try again.'));
    } finally {
      setPayingBookingId(null);
    }
  };

  // ---------------------------------------------------------------------------
  // Reschedule Handlers
  // ---------------------------------------------------------------------------
  const handleOpenRescheduleModal = async (booking: Booking) => {
    setBookingToReschedule(booking);
    setRescheduleReason('');
    setRescheduleError(null);
    setSelectedRescheduleSlot(null);
    setRescheduleSlots(null);

    const whTimezone = booking.dock?.warehouse?.timezone || selectedWarehouse?.timezone;

    // Default reschedule date: same date as current booking in warehouse timezone, or today in warehouse timezone
    const bDate = booking.slotStartTime
      ? formatDateInTimezone(booking.slotStartTime, whTimezone)
      : getTodayDateString(whTimezone);
    setRescheduleDate(bDate);
    setIsRescheduleModalOpen(true);

    // Pre-fetch slots for this warehouse and date
    const warehouseId = booking.dock?.warehouseId;
    if (warehouseId) {
      await fetchRescheduleSlots(warehouseId, bDate);
    } else {
      setIsLoadingRescheduleSlots(false);
    }
  };

  const fetchRescheduleSlots = async (
    warehouseId: number,
    dateStr: string,
    options?: { preserveError?: boolean },
  ) => {
    if (rescheduleDebounceRef.current !== null) {
      window.clearTimeout(rescheduleDebounceRef.current);
      rescheduleDebounceRef.current = null;
    }
    rescheduleRequestRef.current?.abort();
    const controller = new AbortController();
    rescheduleRequestRef.current = controller;

    setIsLoadingRescheduleSlots(true);
    if (!options?.preserveError) {
      setRescheduleError(null);
    }
    try {
      const normalized = await dispatcherDashboardService.fetchRescheduleSlots(
        warehouseId,
        dateStr,
        controller.signal,
      );
      if (!controller.signal.aborted) {
        setRescheduleSlots(normalized);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || isRequestCanceled(err)) return;
      if (!options?.preserveError) {
        setRescheduleError(getApiErrorMessage(err, 'Failed to fetch slots for rescheduling.'));
        setRescheduleSlots([]);
      }
    } finally {
      if (rescheduleRequestRef.current === controller) {
        setIsLoadingRescheduleSlots(false);
      }
    }
  };

  const handleRescheduleDateChange = (newDate: string) => {
    setRescheduleDate(newDate);
    setSelectedRescheduleSlot(null);
    setRescheduleSlots(null);

    if (rescheduleDebounceRef.current !== null) {
      window.clearTimeout(rescheduleDebounceRef.current);
    }

    // Stop an in-flight request for the previous date before the debounce
    // window so its response cannot repopulate stale slots.
    rescheduleRequestRef.current?.abort();
    rescheduleRequestRef.current = null;

    if (!bookingToReschedule?.dock?.warehouseId) {
      setIsLoadingRescheduleSlots(false);
      return;
    }

    setIsLoadingRescheduleSlots(true);
    const warehouseId = bookingToReschedule.dock.warehouseId;
    rescheduleDebounceRef.current = window.setTimeout(() => {
      void fetchRescheduleSlots(warehouseId, newDate);
    }, 250);
  };

  const handleRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingToReschedule) return;

    if (!selectedRescheduleSlot) {
      setRescheduleError('Please select a new available time slot.');
      return;
    }

    setIsSubmittingReschedule(true);
    setRescheduleError(null);

    try {
      const updatedBooking = await dispatcherDashboardService.rescheduleBooking(
        bookingToReschedule.id,
        selectedRescheduleSlot,
        rescheduleReason.trim() || undefined,
      );

      // Update bookings list
      setBookings((prev) => prev.map((b) => (b.id === updatedBooking.id ? updatedBooking : b)));

      setIsRescheduleModalOpen(false);
      setSuccessBanner(
        `Booking #${bookingToReschedule.id} rescheduled successfully to ${formatDateTime(
          selectedRescheduleSlot.slotStartTime,
          'PPp',
          bookingToReschedule.dock?.warehouse?.timezone,
        )}.`,
      );

      // Refresh searched slots if matching date
      if (hasSearchedSlots && targetDate === rescheduleDate) {
        handleSearchSlots();
      }
    } catch (err: unknown) {
      if (isSlotConflictError(err) && selectedRescheduleSlot) {
        const takenSlot = selectedRescheduleSlot;
        const slotWindowLabel = formatSlotWindow(
          takenSlot,
          bookingToReschedule.dock?.warehouse?.timezone,
        );
        const clearConflictMessage = `The selected slot (${slotWindowLabel} on ${takenSlot.dockName}) was just booked by another carrier while you were viewing it. Available slots have been updated — please choose another open slot.`;

        setSelectedRescheduleSlot(null);
        setRescheduleSlots((prev) =>
          removeSlotFromGroups(prev, takenSlot.dockId, takenSlot.slotStartTime),
        );
        setRescheduleError(clearConflictMessage);

        const warehouseId = bookingToReschedule.dock?.warehouseId || Number(selectedWarehouseId);
        if (warehouseId) {
          await fetchRescheduleSlots(warehouseId, rescheduleDate, {
            preserveError: true,
          });
        }
        if (hasSearchedSlots && targetDate === rescheduleDate) {
          await handleSearchSlots(undefined, { preserveError: true });
        }
      } else {
        setRescheduleError(getApiErrorMessage(err, 'Failed to reschedule booking.'));
      }
    } finally {
      setIsSubmittingReschedule(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Cancel Handlers
  // ---------------------------------------------------------------------------
  const handleOpenCancelModal = (booking: Booking) => {
    setBookingToCancel(booking);
    setCancelReason('');
    setCancelError(null);
    setIsCancelModalOpen(true);
  };

  const handleCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingToCancel) return;

    setIsSubmittingCancel(true);
    setCancelError(null);

    try {
      const updatedBooking = await dispatcherDashboardService.cancelBooking(
        bookingToCancel.id,
        cancelReason.trim() || undefined,
      );

      // Update state locally
      setBookings((prev) =>
        prev.map((b) => (b.id === updatedBooking.id ? { ...b, status: 'CANCELLED' } : b)),
      );

      setIsCancelModalOpen(false);
      setSuccessBanner(`Booking #${bookingToCancel.id} has been cancelled and slot released.`);

      // Refresh searched slots if matching
      if (hasSearchedSlots) {
        handleSearchSlots();
      }
    } catch (err: unknown) {
      setCancelError(getApiErrorMessage(err, 'Failed to cancel booking.'));
    } finally {
      setIsSubmittingCancel(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Filtered Bookings for Table
  // ---------------------------------------------------------------------------
  const filteredBookings = useMemo(() => {
    return filterBookings(
      bookings,
      { status: bookingStatusFilter, searchQuery: bookingSearchQuery },
      {
        includeWarehouseName: true,
        getWarehouseTimezone: (booking) => getBookingWarehouseTimezone(booking, warehouses),
      },
    );
  }, [bookings, bookingStatusFilter, bookingSearchQuery, warehouses]);

  // Helper: Count total available slots in current search
  const totalSlotsCount = useMemo(() => {
    if (!searchedSlots) return 0;
    return searchedSlots.reduce((acc, curr) => acc + (curr.slots?.length || 0), 0);
  }, [searchedSlots]);

  return (
    <div className="space-y-4 sm:space-y-6 pb-12">
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 border-b border-gray-200 pb-4 sm:pb-5">
        <div>
          <div className="flex items-center space-x-2">
            <div className="p-2 bg-[#2F4F4F] text-white rounded-lg shadow-sm shrink-0">
              <Truck className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-gray-900">
              Dispatcher Dashboard
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-gray-500 mt-1">
            Search available warehouse time slots, book dock appointments, and manage carrier
            shipments.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
          {/* Browser Local Timezone Badge */}
          <div
            className="inline-flex items-center space-x-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-700 shadow-sm max-w-full"
            title="Your browser's local timezone"
          >
            <Globe className="w-3.5 h-3.5 text-[#2F4F4F] shrink-0" />
            <span className="text-slate-500 font-medium">Local Timezone:</span>
            <strong className="font-bold text-slate-900 truncate">{browserTimezone}</strong>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              fetchBookings();
              if (hasSearchedSlots) handleSearchSlots();
            }}
            isLoading={isLoadingBookings || isSearchingSlots}
            className="flex items-center space-x-1.5 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </Button>
        </div>
      </header>

      {/* Global Alert Banners */}
      {errorMessage && (
        <div
          role="alert"
          className="p-3.5 sm:p-4 bg-red-50 border border-red-200 rounded-lg text-xs sm:text-sm text-red-800 flex items-start space-x-2.5 sm:space-x-3 animate-in fade-in duration-200"
        >
          <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
          <div className="flex-1 font-medium break-words">{errorMessage}</div>
          <button
            onClick={() => setErrorMessage(null)}
            className="text-red-400 hover:text-red-600 p-1 -m-1"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successBanner && (
        <div
          role="status"
          className="p-3.5 sm:p-4 bg-emerald-50 border border-emerald-200 rounded-lg text-xs sm:text-sm text-emerald-800 flex items-start space-x-2.5 sm:space-x-3 animate-in fade-in duration-200"
        >
          <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
          <div className="flex-1 font-medium break-words">{successBanner}</div>
          <button
            onClick={() => setSuccessBanner(null)}
            className="text-emerald-400 hover:text-emerald-600 p-1 -m-1"
            aria-label="Dismiss success message"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SECTION 1: Slot Search & Filter Section                                   */}
      {/* ========================================================================= */}
      <Card className="bg-white shadow-sm border border-gray-200">
        <CardHeader className="border-b border-gray-100 px-3.5 sm:px-6 py-3.5 sm:py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
          <div>
            <CardTitle className="text-sm sm:text-base font-bold text-gray-900 flex items-center space-x-2">
              <Calendar className="w-4 h-4 text-[#2F4F4F] shrink-0" />
              <span>Search & Filter Available Dock Slots</span>
            </CardTitle>
            <p className="text-xs text-gray-500 mt-0.5">
              Select a target warehouse, appointment date, and optional dock bay to query open time
              windows.
            </p>
          </div>

          {selectedWarehouse && (
            <div className="inline-flex items-center space-x-1.5 px-2.5 sm:px-3 py-1.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 self-start sm:self-auto max-w-full">
              <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="truncate">
                {selectedWarehouse.name} Timezone:{' '}
                <strong className="font-bold">
                  {formatTimezoneLabel(selectedWarehouse.timezone)}
                </strong>
              </span>
            </div>
          )}
        </CardHeader>

        <CardContent className="px-3.5 sm:px-6 pt-4 sm:pt-5 pb-4 sm:pb-6 space-y-5 sm:space-y-6">
          <form
            onSubmit={handleSearchSlots}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4 items-end"
          >
            {/* Target Warehouse */}
            <div>
              <Label
                htmlFor="search-warehouse"
                className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center justify-between gap-1"
              >
                <span className="flex items-center space-x-1">
                  <Building className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                  <span>
                    Target Warehouse{' '}
                    <span className="text-red-500" aria-hidden="true">
                      *
                    </span>
                  </span>
                </span>
                {selectedWarehouse?.timezone && (
                  <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded truncate">
                    {selectedWarehouse.timezone}
                  </span>
                )}
              </Label>
              <select
                id="search-warehouse"
                value={selectedWarehouseId}
                onChange={(e) => handleWarehouseChange(e.target.value)}
                disabled={isLoadingInitial || warehouses.length === 0}
                className="w-full min-h-[42px] sm:min-h-[38px] text-base sm:text-sm rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 shadow-sm focus:border-[#2F4F4F] focus:outline-none focus:ring-1 focus:ring-[#2F4F4F]"
              >
                {warehouses.length === 0 ? (
                  <option value="">No warehouses available</option>
                ) : (
                  warehouses.map((wh) => (
                    <option key={wh.id} value={wh.id}>
                      {wh.name} ({wh.address}) — [{wh.timezone || 'UTC'}]
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* Target Date */}
            <div>
              <Label
                htmlFor="search-date"
                className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center space-x-1"
              >
                <Calendar className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                <span>
                  Appointment Date{' '}
                  <span className="text-red-500" aria-hidden="true">
                    *
                  </span>
                </span>
              </Label>
              <Input
                id="search-date"
                type="date"
                min={getTodayDateString(selectedWarehouse?.timezone)}
                max={getMaxAdvanceDateString(
                  selectedWarehouse?.policy?.maxAdvanceDays || 14,
                  selectedWarehouse?.timezone,
                )}
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                required
                className="min-h-[42px] sm:min-h-[38px] text-base sm:text-sm"
              />
            </div>

            {/* Optional Dock Filter */}
            <div>
              <Label
                htmlFor="search-dock"
                className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center space-x-1"
              >
                <WarehouseIcon className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                <span>Dock Bay (Optional)</span>
              </Label>
              <select
                id="search-dock"
                value={selectedDockId}
                onChange={(e) => setSelectedDockId(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] text-base sm:text-sm rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 shadow-sm focus:border-[#2F4F4F] focus:outline-none focus:ring-1 focus:ring-[#2F4F4F]"
              >
                <option value="ALL">All Active Docks</option>
                {currentWarehouseDocks.map((dock) => (
                  <option key={dock.id} value={dock.id}>
                    {dock.name} {dock.status === 'MAINTENANCE' ? '(Under Maintenance)' : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Submit Action */}
            <div>
              <Button
                type="submit"
                variant="primary"
                isLoading={isSearchingSlots}
                disabled={!selectedWarehouseId || !targetDate}
                className="w-full min-h-[42px] sm:min-h-[38px] flex items-center justify-center space-x-1.5 text-sm font-semibold"
              >
                <Search className="w-4 h-4" />
                <span>Find Free Slots</span>
              </Button>
            </div>
          </form>

          {/* Available Slots Display */}
          {isSearchingSlots ? (
            <div
              role="status"
              aria-live="polite"
              className="py-10 sm:py-12 flex flex-col items-center justify-center space-y-2 text-gray-500 text-center px-3"
            >
              <div
                aria-hidden="true"
                className="w-6 h-6 border-2 border-[#2F4F4F] border-t-transparent rounded-full animate-spin"
              />
              <p className="text-xs font-medium">
                Querying warehouse schedule and calculating available slots...
              </p>
            </div>
          ) : hasSearchedSlots && searchedSlots !== null ? (
            <div className="space-y-3.5 sm:space-y-4 pt-3 border-t border-gray-100">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div className="text-xs font-bold uppercase tracking-wider text-gray-700 flex items-center space-x-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#2F4F4F] shrink-0" />
                  <span>
                    Available Time Slots for {searchedDate || targetDate} ({totalSlotsCount} open)
                  </span>
                </div>
                {totalSlotsCount > 0 && (
                  <span className="text-xs text-gray-500">
                    Times in {formatTimezoneLabel(selectedWarehouse?.timezone)} · tap a window to
                    book
                  </span>
                )}
              </div>

              {totalSlotsCount === 0 ? (
                <div className="py-8 sm:py-10 text-center bg-gray-50 border border-dashed border-gray-200 rounded-lg p-4 sm:p-6">
                  <CalendarX className="w-8 h-8 text-gray-400 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-gray-700">No Available Slots Found</p>
                  <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
                    The warehouse may be closed on this day, today's earlier slots may have already
                    started, or all docking intervals are fully booked or under scheduled
                    maintenance. Try choosing another date or dock.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
                  {searchedSlots.map((dockGroup) => (
                    <div
                      key={dockGroup.dockId}
                      className="border border-gray-200 rounded-lg p-3.5 sm:p-4 bg-gray-50/50 hover:bg-gray-50 transition-colors"
                    >
                      <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-gray-200 gap-2">
                        <div className="flex items-center space-x-2 min-w-0">
                          <WarehouseIcon className="w-4 h-4 text-[#2F4F4F] shrink-0" />
                          <h4 className="font-semibold text-sm text-gray-900 truncate">
                            {dockGroup.dockName}
                          </h4>
                        </div>
                        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                          {dockGroup.slots.length} available
                        </span>
                      </div>

                      {dockGroup.slots.length === 0 ? (
                        <p className="text-xs text-gray-400 italic py-2">No open intervals</p>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          {dockGroup.slots.map((slot, index) => {
                            const timeLabel = formatSlotWindow(slot, selectedWarehouse?.timezone);

                            return (
                              <button
                                key={`${dockGroup.dockId}-${slot.slotStartTime}-${index}`}
                                type="button"
                                onClick={() =>
                                  handleOpenBookingModal(
                                    {
                                      id: dockGroup.dockId,
                                      name: dockGroup.dockName,
                                    },
                                    slot,
                                  )
                                }
                                className="group min-h-[48px] flex flex-col items-center justify-center px-2 py-2.5 rounded-md border border-gray-200 bg-white hover:border-[#2F4F4F] hover:bg-[#2F4F4F] hover:text-white active:scale-[0.98] transition-all shadow-sm text-center touch-manipulation"
                              >
                                <span className="text-[11px] sm:text-xs font-bold text-gray-900 group-hover:text-white leading-tight">
                                  {timeLabel}
                                </span>
                                <span className="text-[10px] text-gray-500 group-hover:text-gray-200 mt-1 flex items-center space-x-0.5">
                                  <span>Book</span>
                                  <ArrowRight className="w-2.5 h-2.5 ml-0.5" />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="py-7 sm:py-8 px-4 text-center text-xs text-gray-400 border border-dashed border-gray-200 rounded-lg">
              Select your warehouse and date above, then tap <strong>"Find Free Slots"</strong> to
              view available booking intervals.
            </div>
          )}
        </CardContent>
      </Card>

      {/* ========================================================================= */}
      {/* SECTION 2: Carrier Bookings Management Table                              */}
      {/* ========================================================================= */}
      <Card className="bg-white shadow-sm border border-gray-200">
        <CardHeader className="border-b border-gray-100 px-3.5 sm:px-6 py-3.5 sm:py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-4">
          <div>
            <CardTitle className="text-sm sm:text-base font-bold text-gray-900 flex items-center space-x-2">
              <CalendarCheck className="w-4 h-4 text-[#2F4F4F] shrink-0" />
              <span>Carrier Bookings Management</span>
            </CardTitle>
            <p className="text-xs text-gray-500 mt-0.5">
              Review, reschedule, or cancel active appointments for your fleet.
            </p>
          </div>

          <span className="text-xs font-semibold px-2.5 py-1 bg-gray-100 rounded-md text-gray-700 self-start sm:self-auto">
            {filteredBookings.length} of {bookings.length} Bookings
          </span>
        </CardHeader>

        <CardContent className="px-3.5 sm:px-6 pt-4 pb-4 sm:pb-6 space-y-4">
          {/* Table Filters & Search Bar */}
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            {/* Search Input */}
            <div className="relative flex-1 w-full sm:max-w-sm">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-gray-400" />
              <Input
                placeholder="Search truck, driver, ID, warehouse..."
                value={bookingSearchQuery}
                onChange={(e) => setBookingSearchQuery(e.target.value)}
                className="pl-9 text-sm sm:text-xs min-h-[40px] sm:min-h-[36px]"
              />
              {bookingSearchQuery && (
                <button
                  onClick={() => setBookingSearchQuery('')}
                  className="absolute right-2.5 top-2.5 text-gray-400 hover:text-gray-600 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Status Tabs */}
            <div className="flex items-center space-x-1.5 overflow-x-auto pb-1 sm:pb-0 -mx-1 px-1">
              {BOOKING_STATUS_FILTERS.map(({ value, shortLabel }) => (
                <button
                  key={value}
                  onClick={() => setBookingStatusFilter(value)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap touch-manipulation ${
                    bookingStatusFilter === value
                      ? 'bg-[#2F4F4F] text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {shortLabel}
                </button>
              ))}
            </div>
          </div>

          {/* Helper banner when there are pending payment bookings */}
          {bookings.some((b) => b.status === 'PENDING_PAYMENT') && (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 p-3 bg-amber-50/80 border border-amber-200 rounded-md text-xs text-amber-900">
              <div className="flex items-center space-x-2">
                <CreditCard className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  <strong>Stripe Demo Payment:</strong> Card{' '}
                  <code className="font-mono bg-white px-1 py-0.5 rounded border border-amber-300 font-bold">
                    4242 4242 4242 4242
                  </code>{' '}
                  • Expiry: future date • CVC: any 3 digits
                </span>
              </div>
              <button
                type="button"
                onClick={() => copyCardNumber('4242424242424242')}
                className="shrink-0 text-[11px] font-medium text-amber-900 hover:text-amber-950 bg-amber-100/80 hover:bg-amber-100 px-2 py-0.5 rounded transition-colors flex items-center space-x-1"
              >
                {copiedCard ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span className="text-emerald-700 font-bold">Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy Card Number</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Bookings List / Table */}
          {isLoadingBookings ? (
            <div className="py-12 flex flex-col items-center justify-center space-y-2 text-gray-500">
              <div className="w-6 h-6 border-2 border-[#2F4F4F] border-t-transparent rounded-full animate-spin" />
              <p className="text-xs font-medium">Loading carrier bookings...</p>
            </div>
          ) : filteredBookings.length === 0 ? (
            <div className="py-10 sm:py-12 px-4 text-center text-gray-500 border border-dashed border-gray-200 rounded-lg">
              <CalendarX className="w-8 h-8 text-gray-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-gray-700">No Bookings Found</p>
              <p className="text-xs text-gray-500 mt-1">
                {bookings.length === 0
                  ? 'Your organization has not created any bookings yet. Search for open slots above to book.'
                  : 'No bookings match your selected search or status filters.'}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Card View (Phone / Small Screens) */}
              <div className="md:hidden space-y-3">
                {filteredBookings.map((b) => {
                  const isActionable = b.status === 'BOOKED';
                  const isPendingPayment = b.status === 'PENDING_PAYMENT';
                  const insideLock = isActionable ? isInsideLockWindow(b) : false;
                  const bookingWarehouseTz = getBookingWarehouseTimezone(b, warehouses);

                  return (
                    <div
                      key={b.id}
                      className="rounded-lg border border-gray-200 bg-white p-3.5 shadow-sm space-y-3"
                    >
                      {/* Top row: Booking ID, Warehouse & Status */}
                      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-gray-100">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-[#2F4F4F] bg-slate-100 px-2 py-0.5 rounded">
                              #{b.id}
                            </span>
                            <span className="font-semibold text-sm text-gray-900 truncate">
                              {b.dock?.warehouse?.name || 'Warehouse'}
                            </span>
                          </div>
                          <div className="text-xs text-gray-500 flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
                            <span className="inline-flex items-center space-x-1">
                              <WarehouseIcon className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                              <span>{b.dock?.name || `Dock #${b.dockId}`}</span>
                            </span>
                            <span
                              className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800"
                              title="Warehouse Timezone"
                            >
                              <Globe className="w-3 h-3 text-emerald-600 shrink-0" />
                              <span>{formatTimezoneLabel(bookingWarehouseTz)}</span>
                            </span>
                          </div>
                        </div>
                        <div className="shrink-0">
                          <BookingStatusBadge status={b.status} />
                        </div>
                      </div>

                      {/* Middle Details Grid */}
                      <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div className="col-span-2 bg-gray-50 rounded-md px-2.5 py-2 border border-gray-100 flex items-center justify-between">
                          <span className="text-gray-500 font-medium flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-[#2F4F4F]" />
                            <span>Time:</span>
                          </span>
                          <span className="font-semibold text-gray-900 text-right">
                            {formatDateTime(b.slotStartTime, 'MMM dd, yyyy', bookingWarehouseTz)} •{' '}
                            {formatDateTime(b.slotStartTime, 'h:mm a', bookingWarehouseTz)} –{' '}
                            {formatDateTime(b.slotEndTime, 'h:mm a', bookingWarehouseTz)}
                          </span>
                        </div>

                        <div>
                          <span className="text-[11px] text-gray-500 block mb-0.5">
                            Vehicle (Truck)
                          </span>
                          <div className="inline-flex items-center px-2 py-0.5 rounded bg-gray-100 text-gray-800 font-mono font-bold text-xs border border-gray-300">
                            <Truck className="w-3 h-3 mr-1 text-gray-500 shrink-0" />
                            <span className="truncate">{b.truckPlate || 'N/A'}</span>
                          </div>
                        </div>

                        <div>
                          <span className="text-[11px] text-gray-500 block mb-0.5">Driver</span>
                          <div className="font-medium text-gray-900 truncate">
                            {b.driverName || 'N/A'}
                          </div>
                          {b.driverPhone && (
                            <div className="text-[11px] text-gray-500 truncate">
                              {b.driverPhone}
                            </div>
                          )}
                        </div>

                        {b.cargoNote && (
                          <div className="col-span-2 pt-1 text-gray-600 flex items-start space-x-1.5">
                            <FileText className="w-3.5 h-3.5 text-gray-400 shrink-0 mt-0.5" />
                            <span className="break-words">{b.cargoNote}</span>
                          </div>
                        )}
                      </div>

                      {/* Bottom Action Buttons */}
                      <div className="pt-2 border-t border-gray-100 flex flex-col gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenAuditModal(b)}
                          className="w-full min-h-[34px] text-xs px-2.5 flex items-center justify-center space-x-1.5 border-gray-300 text-gray-700 hover:bg-gray-100"
                          title="View complete booking audit history"
                        >
                          <History className="w-3.5 h-3.5 shrink-0 text-[#2F4F4F]" />
                          <span>View Audit Log</span>
                        </Button>

                        {isPendingPayment ? (
                          <div className="grid grid-cols-2 gap-2">
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => handlePayNow(b)}
                              isLoading={payingBookingId === b.id}
                              className="w-full min-h-[38px] text-xs px-2.5 flex items-center justify-center space-x-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Pay now</span>
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenCancelModal(b)}
                              className="w-full min-h-[38px] text-xs px-2.5 flex items-center justify-center space-x-1 border-rose-200 text-rose-700 hover:bg-rose-50"
                            >
                              <X className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                              <span>Cancel</span>
                            </Button>
                          </div>
                        ) : isActionable ? (
                          <div className="grid grid-cols-2 gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenRescheduleModal(b)}
                              className={`w-full min-h-[38px] text-xs px-2.5 flex items-center justify-center space-x-1 ${
                                insideLock
                                  ? 'border-amber-400 text-amber-800 bg-amber-50 hover:bg-amber-100 font-semibold'
                                  : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                              }`}
                            >
                              <RotateCcw
                                className={`w-3.5 h-3.5 shrink-0 ${insideLock ? 'text-amber-600' : 'text-[#2F4F4F]'}`}
                              />
                              <span className="truncate">
                                {insideLock ? 'Emergency Reschedule' : 'Reschedule'}
                              </span>
                            </Button>

                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenCancelModal(b)}
                              disabled={insideLock}
                              className={`w-full min-h-[38px] text-xs px-2.5 flex items-center justify-center space-x-1 ${
                                insideLock
                                  ? 'border-gray-200 text-gray-400 bg-gray-50 cursor-not-allowed opacity-60'
                                  : 'border-rose-200 text-rose-700 hover:bg-rose-50'
                              }`}
                            >
                              <X
                                className={`w-3.5 h-3.5 shrink-0 ${insideLock ? 'text-gray-400' : 'text-rose-600'}`}
                              />
                              <span>Cancel</span>
                            </Button>
                          </div>
                        ) : (
                          <div className="flex justify-end">
                            <span className="text-[11px] text-gray-400 italic">
                              Appointment Locked
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View */}
              <div className="hidden md:block overflow-x-auto border border-gray-200 rounded-lg">
                <table className="w-full text-left text-xs divide-y divide-gray-200">
                  <caption className="sr-only">Carrier bookings</caption>
                  <thead className="bg-gray-50 text-gray-600 font-semibold uppercase tracking-wider">
                    <tr>
                      <th scope="col" className="px-4 py-3">
                        Booking ID
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Warehouse & Dock
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Warehouse Timezone
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Scheduled Time
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Vehicle (Truck)
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Driver Info
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Cargo Note
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Status
                      </th>
                      <th scope="col" className="px-4 py-3 text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {filteredBookings.map((b) => {
                      const isActionable = b.status === 'BOOKED';
                      const isPendingPayment = b.status === 'PENDING_PAYMENT';
                      const bookingWarehouseTz = getBookingWarehouseTimezone(b, warehouses);

                      return (
                        <tr key={b.id} className="hover:bg-gray-50/80 transition-colors">
                          {/* ID */}
                          <td className="px-4 py-3 font-bold text-gray-900">#{b.id}</td>

                          {/* Warehouse & Dock */}
                          <td className="px-4 py-3">
                            <div className="font-semibold text-gray-900">
                              {b.dock?.warehouse?.name || 'Warehouse'}
                            </div>
                            <div className="text-[11px] text-gray-500 flex items-center space-x-1 mt-0.5">
                              <WarehouseIcon className="w-3 h-3 text-gray-400" />
                              <span>{b.dock?.name || `Dock #${b.dockId}`}</span>
                            </div>
                          </td>

                          {/* Warehouse Timezone */}
                          <td className="px-4 py-3">
                            <span
                              className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 whitespace-nowrap"
                              title={`Warehouse Timezone: ${bookingWarehouseTz}`}
                            >
                              <Globe className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span>{formatTimezoneLabel(bookingWarehouseTz)}</span>
                            </span>
                          </td>

                          {/* Scheduled Time Window */}
                          <td className="px-4 py-3">
                            <div className="font-medium text-gray-900">
                              {formatDateTime(b.slotStartTime, 'MMM dd, yyyy', bookingWarehouseTz)}
                            </div>
                            <div className="text-[11px] text-gray-500 mt-0.5">
                              {formatDateTime(b.slotStartTime, 'h:mm a', bookingWarehouseTz)} –{' '}
                              {formatDateTime(b.slotEndTime, 'h:mm a', bookingWarehouseTz)}
                            </div>
                          </td>

                          {/* Truck Plate */}
                          <td className="px-4 py-3">
                            <div className="inline-flex items-center px-2 py-0.5 rounded bg-gray-100 text-gray-800 font-mono font-bold text-xs border border-gray-300">
                              <Truck className="w-3 h-3 mr-1 text-gray-500" />
                              {b.truckPlate || 'N/A'}
                            </div>
                          </td>

                          {/* Driver */}
                          <td className="px-4 py-3">
                            <div className="font-medium text-gray-900 flex items-center space-x-1">
                              <User className="w-3 h-3 text-gray-400" />
                              <span>{b.driverName || 'N/A'}</span>
                            </div>
                            {b.driverPhone && (
                              <div className="text-[11px] text-gray-500 flex items-center space-x-1 mt-0.5">
                                <Phone className="w-2.5 h-2.5 text-gray-400" />
                                <span>{b.driverPhone}</span>
                              </div>
                            )}
                          </td>

                          {/* Cargo Note */}
                          <td
                            className="px-4 py-3 max-w-[180px] truncate"
                            title={b.cargoNote || ''}
                          >
                            {b.cargoNote ? (
                              <span className="text-gray-700 flex items-center space-x-1">
                                <FileText className="w-3 h-3 text-gray-400 flex-shrink-0" />
                                <span className="truncate">{b.cargoNote}</span>
                              </span>
                            ) : (
                              <span className="text-gray-400 italic">—</span>
                            )}
                          </td>

                          {/* Status */}
                          <td className="px-4 py-3">
                            <BookingStatusBadge status={b.status} />
                          </td>

                          {/* Actions */}
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end space-x-1.5">
                              {/* Audit Log / History Button */}
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleOpenAuditModal(b)}
                                className="h-7 text-xs px-2.5 flex items-center space-x-1 border-gray-300 text-gray-700 hover:bg-gray-100"
                                title="View complete booking audit history"
                              >
                                <History className="w-3 h-3 text-[#2F4F4F]" />
                                <span>History</span>
                              </Button>

                              {isPendingPayment ? (
                                <>
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => handlePayNow(b)}
                                    isLoading={payingBookingId === b.id}
                                    className="h-7 text-xs px-2.5 flex items-center space-x-1"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>Pay now</span>
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleOpenCancelModal(b)}
                                    className="h-7 text-xs px-2.5 flex items-center space-x-1 border-rose-200 text-rose-700 hover:bg-rose-50"
                                  >
                                    <X className="w-3 h-3 text-rose-600" />
                                    <span>Cancel</span>
                                  </Button>
                                </>
                              ) : isActionable ? (
                                <>
                                  {(() => {
                                    const insideLock = isInsideLockWindow(b);
                                    return (
                                      <>
                                        <Button
                                          variant="outline"
                                          size="sm"
                                          onClick={() => handleOpenRescheduleModal(b)}
                                          className={`h-7 text-xs px-2.5 flex items-center space-x-1 ${
                                            insideLock
                                              ? 'border-amber-400 text-amber-800 bg-amber-50 hover:bg-amber-100 font-semibold'
                                              : 'border-gray-300 text-gray-700 hover:bg-gray-100'
                                          }`}
                                          title={
                                            insideLock
                                              ? 'Emergency same-day rescheduling (within 24-hour lock window)'
                                              : 'Reschedule booking'
                                          }
                                        >
                                          <RotateCcw
                                            className={`w-3 h-3 ${insideLock ? 'text-amber-600' : 'text-[#2F4F4F]'}`}
                                          />
                                          <span>
                                            {insideLock ? 'Emergency Reschedule' : 'Reschedule'}
                                          </span>
                                        </Button>

                                        <Button
                                          variant="outline"
                                          size="sm"
                                          onClick={() => handleOpenCancelModal(b)}
                                          disabled={insideLock}
                                          className={`h-7 text-xs px-2.5 flex items-center space-x-1 ${
                                            insideLock
                                              ? 'border-gray-200 text-gray-400 bg-gray-50 cursor-not-allowed opacity-60'
                                              : 'border-rose-200 text-rose-700 hover:bg-rose-50'
                                          }`}
                                          title={
                                            insideLock
                                              ? 'Cancellations locked within 24 hours of arrival under warehouse policy'
                                              : 'Cancel booking'
                                          }
                                        >
                                          <X
                                            className={`w-3 h-3 ${insideLock ? 'text-gray-400' : 'text-rose-600'}`}
                                          />
                                          <span>Cancel</span>
                                        </Button>
                                      </>
                                    );
                                  })()}
                                </>
                              ) : (
                                <span className="text-[11px] text-gray-400 italic">Locked</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ========================================================================= */}
      {/* MODAL 1: Create Booking Modal                                             */}
      {/* ========================================================================= */}
      {isBookingModalOpen && selectedSlotForBooking && (
        <div
          ref={bookingDialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-booking-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200 outline-none"
        >
          <div className="bg-white rounded-t-xl sm:rounded-lg shadow-xl border border-gray-300 max-w-lg w-full max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="bg-[#2F4F4F] text-white px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-2">
                <CalendarCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                <h3 id="create-booking-title" className="font-bold text-sm sm:text-base">
                  Book Warehouse Dock Slot
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsBookingModalOpen(false)}
                className="text-white/80 hover:text-white transition-colors p-1 -m-1"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form
              onSubmit={handleCreateBookingSubmit}
              className="p-4 sm:p-5 space-y-4 overflow-y-auto"
            >
              {/* Selected Slot Summary Box */}
              <div className="p-3 bg-gray-50 border border-gray-200 rounded-md text-xs space-y-1.5 text-gray-700">
                <div className="flex flex-col sm:flex-row sm:justify-between font-medium gap-0.5">
                  <span className="text-gray-500">Warehouse:</span>
                  <span className="font-semibold text-gray-900">
                    {selectedSlotForBooking.warehouseName}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:justify-between font-medium gap-0.5">
                  <span className="text-gray-500">Dock Bay:</span>
                  <span className="font-semibold text-gray-900">
                    {selectedSlotForBooking.dockName}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:justify-between font-medium gap-0.5">
                  <span className="text-gray-500">Time Window:</span>
                  <span className="font-bold text-[#2F4F4F]">
                    {selectedSlotForBooking.slotDate ? `${selectedSlotForBooking.slotDate} · ` : ''}
                    {formatSlotWindow(
                      selectedSlotForBooking,
                      selectedSlotForBooking.warehouseTimezone,
                    )}
                    {selectedSlotForBooking.warehouseTimezone
                      ? ` (${selectedSlotForBooking.warehouseTimezone})`
                      : ''}
                  </span>
                </div>
                {selectedSlotForBooking.slotPriceCents !== undefined &&
                  selectedSlotForBooking.currency && (
                    <div className="flex flex-col sm:flex-row sm:justify-between font-medium gap-0.5 pt-1 border-t border-gray-200">
                      <span className="text-gray-500">Slot price:</span>
                      <span className="font-bold text-emerald-700">
                        {formatMoney(
                          selectedSlotForBooking.slotPriceCents,
                          selectedSlotForBooking.currency,
                        )}
                      </span>
                    </div>
                  )}
              </div>

              <div className="rounded-md border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900 space-y-1.5">
                <div className="flex items-center justify-between font-semibold text-amber-900">
                  <span className="flex items-center space-x-1.5">
                    <CreditCard className="w-4 h-4 text-amber-700" />
                    <span>Stripe Demo Card Details</span>
                  </span>
                  <span className="text-[10px] font-mono bg-amber-100 px-1.5 py-0.5 rounded border border-amber-300">
                    Test Mode
                  </span>
                </div>
                <p className="text-[11px] text-amber-800 leading-snug">
                  You will be redirected to Stripe&apos;s checkout page to complete the payment. Use the demo card below:
                </p>
                <div className="flex items-center justify-between bg-white/90 border border-amber-200 rounded px-2.5 py-1.5 mt-1 font-mono">
                  <div>
                    <span className="text-[10px] uppercase text-gray-400 block leading-tight font-sans">Card Number</span>
                    <span className="font-bold text-gray-900 tracking-wider">4242 4242 4242 4242</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyCardNumber('4242424242424242')}
                    className="flex items-center space-x-1 text-[11px] font-sans font-medium text-amber-800 hover:text-amber-950 bg-amber-100/70 hover:bg-amber-100 px-2 py-1 rounded transition-colors"
                    title="Copy card number"
                  >
                    {copiedCard ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px] text-amber-800 pt-0.5">
                  <span>Expiry: <strong className="font-mono">Any future date (e.g. 12/28)</strong></span>
                  <span>CVC: <strong className="font-mono">Any 3 digits (e.g. 123)</strong></span>
                </div>
              </div>

              <p className="text-[11px] text-gray-500 leading-relaxed">
                The slot is held for a short time and confirmed automatically once Stripe confirms the payment.
              </p>

              {bookingModalError && (
                <div
                  id="booking-modal-error"
                  role="alert"
                  className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-start space-x-2"
                >
                  <AlertCircle
                    className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{bookingModalError}</span>
                </div>
              )}

              {/* Truck Plate */}
              <div>
                <Label
                  htmlFor="create-truckPlate"
                  className="text-xs font-semibold text-gray-700 mb-1 flex items-center space-x-1"
                >
                  <Truck className="w-3.5 h-3.5 text-gray-500" />
                  <span>
                    Truck License Plate{' '}
                    <span className="text-red-500" aria-hidden="true">
                      *
                    </span>
                  </span>
                </Label>
                <Input
                  id="create-truckPlate"
                  placeholder="e.g. WP-CA-4029"
                  value={bookingFormData.truckPlate}
                  onChange={(e) =>
                    setBookingFormData({
                      ...bookingFormData,
                      truckPlate: e.target.value,
                    })
                  }
                  required
                  hasError={Boolean(bookingModalError)}
                  aria-invalid={Boolean(bookingModalError)}
                  aria-describedby={bookingModalError ? 'booking-modal-error' : undefined}
                  className="text-base sm:text-sm font-mono uppercase min-h-[42px] sm:min-h-[38px]"
                />
              </div>

              {/* Driver Name & Phone Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label
                    htmlFor="create-driverName"
                    className="text-xs font-semibold text-gray-700 mb-1 flex items-center space-x-1"
                  >
                    <User className="w-3.5 h-3.5 text-gray-500" />
                    <span>
                      Driver Name{' '}
                      <span className="text-red-500" aria-hidden="true">
                        *
                      </span>
                    </span>
                  </Label>
                  <Input
                    id="create-driverName"
                    placeholder="e.g. Nuwan Perera"
                    value={bookingFormData.driverName}
                    onChange={(e) =>
                      setBookingFormData({
                        ...bookingFormData,
                        driverName: e.target.value,
                      })
                    }
                    required
                    hasError={Boolean(bookingModalError)}
                    aria-invalid={Boolean(bookingModalError)}
                    aria-describedby={bookingModalError ? 'booking-modal-error' : undefined}
                    className="text-base sm:text-sm min-h-[42px] sm:min-h-[38px]"
                  />
                </div>

                <div>
                  <Label
                    htmlFor="create-driverPhone"
                    className="text-xs font-semibold text-gray-700 mb-1 flex items-center space-x-1"
                  >
                    <Phone className="w-3.5 h-3.5 text-gray-500" />
                    <span>
                      Driver Phone{' '}
                      <span className="text-red-500" aria-hidden="true">
                        *
                      </span>
                    </span>
                  </Label>
                  <Input
                    id="create-driverPhone"
                    placeholder="e.g. +94771234567"
                    value={bookingFormData.driverPhone}
                    onChange={(e) =>
                      setBookingFormData({
                        ...bookingFormData,
                        driverPhone: e.target.value,
                      })
                    }
                    required
                    hasError={Boolean(bookingModalError)}
                    aria-invalid={Boolean(bookingModalError)}
                    aria-describedby={bookingModalError ? 'booking-modal-error' : undefined}
                    className="text-base sm:text-sm min-h-[42px] sm:min-h-[38px]"
                  />
                </div>
              </div>

              {/* Cargo Note */}
              <div>
                <Label
                  htmlFor="create-cargoNote"
                  className="text-xs font-semibold text-gray-700 mb-1 flex items-center space-x-1"
                >
                  <FileText className="w-3.5 h-3.5 text-gray-500" />
                  <span>Cargo Note / Instructions (Optional)</span>
                </Label>
                <textarea
                  id="create-cargoNote"
                  rows={2}
                  placeholder="e.g. 20 pallets of temperature-sensitive produce, requires forklift..."
                  value={bookingFormData.cargoNote}
                  onChange={(e) =>
                    setBookingFormData({
                      ...bookingFormData,
                      cargoNote: e.target.value,
                    })
                  }
                  aria-invalid={Boolean(bookingModalError)}
                  aria-describedby={bookingModalError ? 'booking-modal-error' : undefined}
                  className="w-full text-base sm:text-xs rounded-md border border-gray-300 p-2.5 sm:p-2 text-gray-900 shadow-sm focus:border-[#2F4F4F] focus:outline-none focus:ring-1 focus:ring-[#2F4F4F]"
                />
              </div>

              {/* Modal Actions */}
              <div className="pt-3 border-t border-gray-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsBookingModalOpen(false)}
                  disabled={isSubmittingBooking}
                  className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] justify-center"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  isLoading={isSubmittingBooking}
                  className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] flex items-center justify-center space-x-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Confirm Booking</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: Reschedule Booking Modal                                         */}
      {/* ========================================================================= */}
      {isRescheduleModalOpen && bookingToReschedule && (
        <div
          ref={rescheduleDialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby="reschedule-booking-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200 outline-none"
        >
          <div className="bg-white rounded-t-xl sm:rounded-lg shadow-xl border border-gray-300 max-w-xl w-full max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="bg-[#2F4F4F] text-white px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-2">
                <RotateCcw className="w-5 h-5 text-amber-400 shrink-0" />
                <h3 id="reschedule-booking-title" className="font-bold text-sm sm:text-base">
                  Reschedule Booking #{bookingToReschedule.id}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsRescheduleModalOpen(false)}
                className="text-white/80 hover:text-white transition-colors p-1 -m-1"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form
              onSubmit={handleRescheduleSubmit}
              className="p-4 sm:p-5 space-y-4 overflow-y-auto"
            >
              {/* Current Booking Info */}
              <div className="p-3 bg-gray-50 border border-gray-200 rounded-md text-xs space-y-1.5 text-gray-700">
                <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5">
                  <span className="text-gray-500">Warehouse:</span>
                  <span className="font-semibold text-gray-900">
                    {bookingToReschedule.dock?.warehouse?.name || 'Warehouse'}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5">
                  <span className="text-gray-500">Current Slot:</span>
                  <span className="font-semibold text-gray-900">
                    {bookingToReschedule.dock?.name} (
                    {formatDateTime(
                      bookingToReschedule.slotStartTime,
                      'PPp',
                      bookingToReschedule.dock?.warehouse?.timezone,
                    )}{' '}
                    –{' '}
                    {formatDateTime(
                      bookingToReschedule.slotEndTime,
                      'p',
                      bookingToReschedule.dock?.warehouse?.timezone,
                    )}
                    )
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5">
                  <span className="text-gray-500">Truck / Driver:</span>
                  <span className="font-semibold text-gray-900">
                    {bookingToReschedule.truckPlate} ({bookingToReschedule.driverName})
                  </span>
                </div>
              </div>

              {rescheduleError && (
                <div
                  id="reschedule-modal-error"
                  role="alert"
                  className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-start space-x-2"
                >
                  <AlertCircle
                    className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{rescheduleError}</span>
                </div>
              )}

              {isInsideLockWindow(bookingToReschedule) && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-md text-xs text-amber-900 flex items-start space-x-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Emergency Same-Day Rescheduling Active</p>
                    <p className="mt-0.5 text-amber-800">
                      This booking is within the 24-hour lock window. Under warehouse policy,
                      standard cancellations are blocked and rescheduling is strictly restricted to
                      available time slots on the same calendar day ({rescheduleDate}).
                    </p>
                  </div>
                </div>
              )}

              {/* Date Selection for New Slot */}
              <div>
                <Label
                  htmlFor="reschedule-date"
                  className="text-xs font-semibold text-gray-700 mb-1 flex items-center space-x-1"
                >
                  <Calendar className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                  <span>
                    Select New Date{' '}
                    <span className="text-red-500" aria-hidden="true">
                      *
                    </span>
                    {isInsideLockWindow(bookingToReschedule) && (
                      <span className="ml-1 text-[11px] font-normal text-amber-700">
                        (Locked to same day for emergency reschedule)
                      </span>
                    )}
                  </span>
                </Label>
                <Input
                  id="reschedule-date"
                  type="date"
                  min={
                    isInsideLockWindow(bookingToReschedule) ? rescheduleDate : getTodayDateString()
                  }
                  max={isInsideLockWindow(bookingToReschedule) ? rescheduleDate : undefined}
                  disabled={isInsideLockWindow(bookingToReschedule)}
                  value={rescheduleDate}
                  onChange={(e) => handleRescheduleDateChange(e.target.value)}
                  required
                  hasError={Boolean(rescheduleError)}
                  aria-invalid={Boolean(rescheduleError)}
                  aria-describedby={rescheduleError ? 'reschedule-modal-error' : undefined}
                  className="text-base sm:text-sm min-h-[42px] sm:min-h-[38px] disabled:bg-gray-100 disabled:text-gray-600 disabled:cursor-not-allowed"
                />
              </div>

              {/* Available Slots for this Date */}
              <div>
                <Label
                  id="reschedule-slot-label"
                  className="text-xs font-semibold text-gray-700 mb-1.5 flex items-center space-x-1"
                >
                  <Clock className="w-3.5 h-3.5 text-gray-500" aria-hidden="true" />
                  <span>
                    Choose an Available Time Slot{' '}
                    <span className="text-red-500" aria-hidden="true">
                      *
                    </span>
                  </span>
                </Label>

                {isLoadingRescheduleSlots ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="py-6 flex flex-col items-center justify-center space-y-2 text-gray-500"
                  >
                    <div
                      aria-hidden="true"
                      className="w-5 h-5 border-2 border-[#2F4F4F] border-t-transparent rounded-full animate-spin"
                    />
                    <p className="text-xs">Fetching open slots for {rescheduleDate}...</p>
                  </div>
                ) : !rescheduleSlots ||
                  rescheduleSlots.length === 0 ||
                  rescheduleSlots.every((d) => d.slots.length === 0) ? (
                  <div className="p-4 text-center text-xs text-gray-500 bg-gray-50 border border-dashed border-gray-200 rounded-md">
                    No free slots found on this date. Please pick another date.
                  </div>
                ) : (
                  <div
                    role="group"
                    aria-labelledby="reschedule-slot-label"
                    className="max-h-48 overflow-y-auto space-y-3 border border-gray-200 p-2.5 rounded-md bg-gray-50"
                  >
                    {rescheduleSlots.map((dockGroup) => (
                      <div key={dockGroup.dockId} className="space-y-1.5">
                        <div className="text-xs font-bold text-gray-800 flex items-center space-x-1">
                          <WarehouseIcon className="w-3 h-3 text-[#2F4F4F]" />
                          <span>{dockGroup.dockName}</span>
                        </div>

                        {dockGroup.slots.length === 0 ? (
                          <p className="text-[11px] text-gray-400 italic">No available slots</p>
                        ) : (
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                            {dockGroup.slots.map((slot, sIdx) => {
                              const isSelected =
                                selectedRescheduleSlot?.dockId === dockGroup.dockId &&
                                selectedRescheduleSlot?.slotStartTime === slot.slotStartTime;

                              return (
                                <button
                                  key={`${dockGroup.dockId}-${sIdx}`}
                                  type="button"
                                  onClick={() =>
                                    setSelectedRescheduleSlot({
                                      dockId: dockGroup.dockId,
                                      dockName: dockGroup.dockName,
                                      slotStartTime: slot.slotStartTime,
                                      slotEndTime: slot.slotEndTime,
                                      localStartTime: slot.localStartTime,
                                      localEndTime: slot.localEndTime,
                                    })
                                  }
                                  aria-pressed={isSelected}
                                  className={`min-h-[40px] px-2 py-2 rounded text-[11px] sm:text-xs font-semibold border transition-all text-center touch-manipulation focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2F4F4F] ${
                                    isSelected
                                      ? 'bg-[#2F4F4F] text-white border-[#2F4F4F] ring-2 ring-[#2F4F4F]/30'
                                      : 'bg-white text-gray-800 border-gray-200 hover:border-gray-400'
                                  }`}
                                >
                                  {formatSlotWindow(
                                    slot,
                                    bookingToReschedule?.dock?.warehouse?.timezone,
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Reschedule Reason */}
              <div>
                <Label
                  htmlFor="reschedule-reason"
                  className="text-xs font-semibold text-gray-700 mb-1 flex items-center space-x-1"
                >
                  <FileText className="w-3.5 h-3.5 text-gray-500" />
                  <span>Reschedule Reason (Optional)</span>
                </Label>
                <Input
                  id="reschedule-reason"
                  placeholder="e.g. Driver caught in interstate traffic"
                  value={rescheduleReason}
                  onChange={(e) => setRescheduleReason(e.target.value)}
                  hasError={Boolean(rescheduleError)}
                  aria-invalid={Boolean(rescheduleError)}
                  aria-describedby={rescheduleError ? 'reschedule-modal-error' : undefined}
                  className="text-base sm:text-xs min-h-[42px] sm:min-h-[38px]"
                />
              </div>

              {/* Modal Actions */}
              <div className="pt-3 border-t border-gray-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsRescheduleModalOpen(false)}
                  disabled={isSubmittingReschedule}
                  className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] justify-center"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  isLoading={isSubmittingReschedule}
                  disabled={!selectedRescheduleSlot}
                  className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] flex items-center justify-center space-x-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Confirm Reschedule</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: Cancel Booking Modal                                             */}
      {/* ========================================================================= */}
      {isCancelModalOpen && bookingToCancel && (
        <div
          ref={cancelDialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-booking-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200 outline-none"
        >
          <div className="bg-white rounded-t-xl sm:rounded-lg shadow-xl border border-gray-300 max-w-md w-full max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="bg-rose-700 text-white px-4 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-2">
                <XCircle className="w-5 h-5 text-white shrink-0" />
                <h3 id="cancel-booking-title" className="font-bold text-sm sm:text-base">
                  Cancel Booking #{bookingToCancel.id}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCancelModalOpen(false)}
                className="text-white/80 hover:text-white transition-colors p-1 -m-1"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleCancelSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              <p className="text-xs text-gray-600 leading-relaxed">
                Are you sure you want to cancel this booking? This will immediately release the time
                slot on <strong className="text-gray-900">{bookingToCancel.dock?.name}</strong> at{' '}
                <strong className="text-gray-900">{bookingToCancel.dock?.warehouse?.name}</strong>{' '}
                for other carriers.
              </p>

              {/* Booking Snapshot */}
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-md text-xs space-y-1.5 text-rose-900">
                <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5">
                  <span className="text-rose-700">Scheduled Time:</span>
                  <span className="font-bold">
                    {formatDateTime(
                      bookingToCancel.slotStartTime,
                      'MMM dd, yyyy, h:mm a',
                      bookingToCancel.dock?.warehouse?.timezone,
                    )}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5">
                  <span className="text-rose-700">Truck / Driver:</span>
                  <span className="font-bold">
                    {bookingToCancel.truckPlate} ({bookingToCancel.driverName})
                  </span>
                </div>
              </div>

              {cancelError && (
                <div
                  id="cancel-modal-error"
                  role="alert"
                  className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-start space-x-2"
                >
                  <AlertCircle
                    className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{cancelError}</span>
                </div>
              )}

              {isInsideLockWindow(bookingToCancel) && (
                <div className="p-3 bg-red-50 border border-red-300 rounded-md text-xs text-red-900 flex items-start space-x-2">
                  <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Cancellation Locked (24-Hour Policy Window)</p>
                    <p className="mt-0.5 text-red-800">
                      Under warehouse policy, bookings within 24 hours of scheduled arrival cannot
                      be cancelled. Please use <strong>Emergency Same-Day Rescheduling</strong> if
                      you need to adjust this appointment.
                    </p>
                  </div>
                </div>
              )}

              {/* Cancellation Reason */}
              <div>
                <Label
                  htmlFor="cancel-reason"
                  className="text-xs font-semibold text-gray-700 mb-1 flex items-center space-x-1"
                >
                  <FileText className="w-3.5 h-3.5 text-gray-500" />
                  <span>Reason for Cancellation (Optional)</span>
                </Label>
                <Input
                  id="cancel-reason"
                  placeholder="e.g. Shipment order cancelled by shipper"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  disabled={isInsideLockWindow(bookingToCancel)}
                  hasError={Boolean(cancelError)}
                  aria-invalid={Boolean(cancelError)}
                  aria-describedby={cancelError ? 'cancel-modal-error' : undefined}
                  className="text-base sm:text-xs min-h-[42px] sm:min-h-[38px] disabled:bg-gray-100 disabled:text-gray-500"
                />
              </div>

              {/* Modal Actions */}
              <div className="pt-3 border-t border-gray-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsCancelModalOpen(false)}
                  disabled={isSubmittingCancel}
                  className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] justify-center"
                >
                  Keep Booking
                </Button>
                {isInsideLockWindow(bookingToCancel) ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const b = bookingToCancel;
                      setIsCancelModalOpen(false);
                      handleOpenRescheduleModal(b);
                    }}
                    className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center justify-center space-x-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Emergency Reschedule</span>
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    size="sm"
                    isLoading={isSubmittingCancel}
                    className="w-full sm:w-auto min-h-[42px] sm:min-h-[34px] bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center justify-center space-x-1"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Confirm Cancellation</span>
                  </Button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Booking Audit Log & Lifecycle History Modal */}
      <BookingAuditLogModal
        booking={selectedBookingForAudit}
        isOpen={isAuditModalOpen}
        onClose={() => setIsAuditModalOpen(false)}
      />
    </div>
  );
};

export default DispatcherDashboard;
