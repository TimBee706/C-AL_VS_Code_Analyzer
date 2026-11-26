/**
 * Target profiles (§3.1): Classic-only releases (4.0, 5.0) and the RTC generation (2009–2018). The status values are honest evidence levels (§3.2) and must only
 * be raised with documented fixtures/tests — see docs/compatibility/matrix.md.
 */
export type ProfileId =
  | 'NAV40'
  | 'NAV40SP3'
  | 'NAV50'
  | 'NAV50SP1'
  | 'NAV2009'
  | 'NAV2009SP1'
  | 'NAV2009R2'
  | 'NAV2013'
  | 'NAV2013R2'
  | 'NAV2015'
  | 'NAV2016'
  | 'NAV2017'
  | 'NAV2018';

import type { ObjectType } from '../export-parser/model';

export type EvidenceStatus = 'planned' | 'experimental' | 'tested' | 'verified';

export interface TargetProfile {
  id: ProfileId;
  displayName: string;
  /** Major platform generation, used for coarse feature gates. */
  generation: 2005 | 2007 | 2009 | 2013 | 2015 | 2016 | 2017 | 2018;
  /** Classic Forms/Dataports may occur in the export (NAV 2009 family). */
  classicObjectsPossible: boolean;
  /** Events/subscribers (EventSubscriber attributes) available. */
  events: boolean;
  /** Object types that can occur in an export of this profile (LNG-012). */
  objectTypes: readonly ObjectType[];
  status: Record<'exportStructure' | 'language' | 'builtins' | 'triggers' | 'properties', EvidenceStatus>;
}

/** Classic only (NAV 4.0, 5.0): forms, dataports, no pages, no queries. */
const TYPES_CLASSIC: readonly ObjectType[] = ['Table', 'Form', 'Report', 'Dataport', 'XMLport', 'Codeunit', 'MenuSuite'];
/** NAV 2009 family: RTC pages next to classic forms/dataports; no queries. */
const TYPES_2009: readonly ObjectType[] = ['Table', 'Form', 'Page', 'Report', 'Dataport', 'XMLport', 'Codeunit', 'MenuSuite'];
/** NAV 2013+: forms and dataports were removed, queries were added. */
const TYPES_2013: readonly ObjectType[] = ['Table', 'Page', 'Report', 'XMLport', 'Query', 'Codeunit', 'MenuSuite'];

const planned = { exportStructure: 'planned', language: 'planned', builtins: 'planned', triggers: 'planned', properties: 'planned' } as const;

export const PROFILES: readonly TargetProfile[] = [
  { id: 'NAV40', displayName: 'Navision 4.0 (Classic)', generation: 2005, classicObjectsPossible: true, events: false, objectTypes: TYPES_CLASSIC, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV40SP3', displayName: 'Navision 4.0 SP3 (Classic)', generation: 2005, classicObjectsPossible: true, events: false, objectTypes: TYPES_CLASSIC, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV50', displayName: 'Dynamics NAV 5.0 (Classic)', generation: 2007, classicObjectsPossible: true, events: false, objectTypes: TYPES_CLASSIC, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV50SP1', displayName: 'Dynamics NAV 5.0 SP1 (Classic)', generation: 2007, classicObjectsPossible: true, events: false, objectTypes: TYPES_CLASSIC, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV2009', displayName: 'Dynamics NAV 2009', generation: 2009, classicObjectsPossible: true, events: false, objectTypes: TYPES_2009, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV2009SP1', displayName: 'Dynamics NAV 2009 SP1', generation: 2009, classicObjectsPossible: true, events: false, objectTypes: TYPES_2009, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV2009R2', displayName: 'Dynamics NAV 2009 R2', generation: 2009, classicObjectsPossible: true, events: false, objectTypes: TYPES_2009, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV2013', displayName: 'Dynamics NAV 2013', generation: 2013, classicObjectsPossible: false, events: false, objectTypes: TYPES_2013, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV2013R2', displayName: 'Dynamics NAV 2013 R2', generation: 2013, classicObjectsPossible: false, events: false, objectTypes: TYPES_2013, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV2015', displayName: 'Dynamics NAV 2015', generation: 2015, classicObjectsPossible: false, events: false, objectTypes: TYPES_2013, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV2016', displayName: 'Dynamics NAV 2016', generation: 2016, classicObjectsPossible: false, events: true, objectTypes: TYPES_2013, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV2017', displayName: 'Dynamics NAV 2017', generation: 2017, classicObjectsPossible: false, events: true, objectTypes: TYPES_2013, status: { ...planned, exportStructure: 'experimental' } },
  { id: 'NAV2018', displayName: 'Dynamics NAV 2018', generation: 2018, classicObjectsPossible: false, events: true, objectTypes: TYPES_2013, status: { ...planned, exportStructure: 'experimental' } },
];

export function findProfile(id: string): TargetProfile | undefined {
  return PROFILES.find((p) => p.id.toLowerCase() === id.toLowerCase());
}
