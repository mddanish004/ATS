export type AvailabilityRequest = {
  startDate: string;
  endDate: string;
  timezone: string;
};

export type TimeSlot = {
  start: string;
  end: string;
};

export type CalendarEventInput = {
  title: string;
  description: string;
  start: string;
  end: string;
  timezone: string;
  attendees: string[];
  location?: string | null;
};

export interface CalendarProvider {
  readonly name: string;
  getAvailability(request: AvailabilityRequest): Promise<TimeSlot[]>;
  createEvent(event: CalendarEventInput): Promise<string>;
  updateEvent(eventId: string, event: CalendarEventInput): Promise<void>;
  cancelEvent(eventId: string): Promise<void>;
}
