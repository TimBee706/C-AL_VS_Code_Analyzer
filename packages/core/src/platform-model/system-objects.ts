import type { ObjectType } from '../export-parser/model';

/**
 * System and virtual tables that exist in every Classic/RTC database but never appear in a text
 * export (ids 2000000000 and above). They are known to the analyser as external objects: a
 * reference to them is never "not part of the project", but their fields are not modelled, so
 * member checks on them are skipped (analysis boundary, not an error).
 *
 * Ids are only listed where the name→id mapping is reliable; any table id ≥ 2000000000 is
 * accepted as a system table regardless of this list.
 */
export const SYSTEM_TABLE_MIN_ID = 2000000000;

export const SYSTEM_TABLES: readonly { id?: number; name: string }[] = [
  { id: 2000000001, name: 'Object' },
  { id: 2000000002, name: 'User' },
  { id: 2000000003, name: 'Member Of' },
  { id: 2000000004, name: 'User Role' },
  { id: 2000000005, name: 'Permission' },
  { id: 2000000006, name: 'Company' },
  { id: 2000000007, name: 'Date' },
  { id: 2000000009, name: 'Session' },
  { id: 2000000010, name: 'Database File' },
  { id: 2000000020, name: 'Drive' },
  { id: 2000000022, name: 'File' },
  { id: 2000000026, name: 'Integer' },
  { id: 2000000028, name: 'Table Information' },
  { id: 2000000029, name: 'System Object' },
  { id: 2000000037, name: 'Performance' },
  { id: 2000000038, name: 'AllObj' },
  { id: 2000000039, name: 'Printer' },
  { id: 2000000040, name: 'License Information' },
  { id: 2000000041, name: 'Field' },
  { id: 2000000042, name: 'OLE Control' },
  { id: 2000000043, name: 'License Permission' },
  { id: 2000000044, name: 'Permission Range' },
  { id: 2000000045, name: 'Windows Language' },
  { id: 2000000048, name: 'Database' },
  { id: 2000000049, name: 'Code Coverage' },
  { id: 2000000053, name: 'Windows Access Control' },
  { id: 2000000054, name: 'Windows Login' },
  { id: 2000000055, name: 'SID - Account ID' },
  { id: 2000000056, name: 'User SID' },
  { id: 2000000058, name: 'AllObjWithCaption' },
  { id: 2000000063, name: 'Key' },
  { id: 2000000065, name: 'Send-To Program' },
  { id: 2000000066, name: 'Style Sheet' },
  { id: 2000000067, name: 'User Default Style Sheet' },
  { id: 2000000068, name: 'Record Link' },
  { name: 'Server' },
  { name: 'Database Locks' },
  { name: 'Monitor' },
  { name: 'Object Tracking' },
  { name: 'Object Metadata' },
  { name: 'Profile' },
  { name: 'Add-in' },
  { name: 'Web Service' },
  { name: 'Active Session' },
  { name: 'Session Event' },
  { name: 'Media' },
  { name: 'Media Set' },
  { name: 'Event Subscription' },
  { name: 'Table Metadata' },
  { name: 'Page Metadata' },
  { name: 'Report Metadata' },
  { name: 'Codeunit Metadata' },
  // 0.3.5: system tables of NAV 2013–2018 that real exports reference by name (TableRelation, Record "...")
  { name: 'Aggregate Permission Set' },
  { name: 'Permission Set' },
  { name: 'Access Control' },
  { name: 'User Property' },
  { name: 'User Personalization' },
  { name: 'User Metadata' },
  { name: 'Profile Metadata' },
  { name: 'Tenant Permission Set' },
  { name: 'Tenant Permission' },
  { name: 'Tenant Web Service' },
  { name: 'Tenant Web Service Columns' },
  { name: 'Tenant Web Service Filter' },
  { name: 'Tenant Web Service OData' },
  { name: 'Tenant Media' },
  { name: 'Tenant Media Set' },
  { name: 'Tenant Media Thumbnails' },
  { name: 'Tenant Profile' },
  { name: 'Server Instance' },
  { name: 'Device' },
  { name: 'NAV App' },
  { name: 'NAV App Installed App' },
  { name: 'NAV App Object Metadata' },
  { name: 'Scheduled Task' },
  { name: 'Debugger Breakpoint' },
  { name: 'Debugger Watch' },
  { name: 'Debugger Call Stack' },
  { name: 'Debugger Variable' },
  { name: 'Document Service' },
  { name: 'Upgrade Blob Storage' },
  { name: 'Table Synch. Setup' },
  { name: 'API Webhook Subscription' },
  { name: 'API Webhook Notification' },
  { name: 'Page Data Personalization' },
  { name: 'Report Layout' },
  { name: 'Query Metadata' },
  { name: 'Page Control Field' },
  { name: 'Page Table Field' },
];

const SYSTEM_TABLE_NAMES = new Map(SYSTEM_TABLES.map((t) => [t.name.toUpperCase(), t]));

/** Object declared in calconfig.json `platform.objects`: exists in the database, not in the export. */
export interface ExternalObjectDecl {
  type: ObjectType;
  /** Single id, or an inclusive range. */
  id?: number;
  idTo?: number;
  name?: string;
}

/** Answers whether an object that is not part of the export is still known to exist. */
export class ExternalObjects {
  private readonly names = new Map<string, ExternalObjectDecl>();
  private readonly ranges: ExternalObjectDecl[] = [];

  constructor(decls: readonly ExternalObjectDecl[] = []) {
    for (const d of decls) {
      if (d.name) this.names.set(`${d.type}:${d.name.toUpperCase()}`, d);
      if (d.id !== undefined) this.ranges.push(d);
    }
  }

  /** Description of the external object ('system table', 'declared in calconfig.json'), or undefined. */
  byId(type: ObjectType, id: number): string | undefined {
    if (type === 'Table' && id >= SYSTEM_TABLE_MIN_ID) return 'system table';
    for (const r of this.ranges) if (r.type === type && id >= r.id! && id <= (r.idTo ?? r.id!)) return 'declared in calconfig.json (platform.objects)';
    return undefined;
  }

  byName(type: ObjectType, name: string): string | undefined {
    const upper = name.toUpperCase();
    if (type === 'Table' && SYSTEM_TABLE_NAMES.has(upper)) return 'system table';
    if (this.names.has(`${type}:${upper}`)) return 'declared in calconfig.json (platform.objects)';
    return undefined;
  }
}
