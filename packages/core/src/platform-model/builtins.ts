/**
 * Baseline built-in model shared by all RTC profiles. Status: experimental — compiled from the
 * documented C/AL function reference, not yet differentiated per profile (S05 adds version gates).
 * Unknown built-ins must never become "missing user function" errors (LNG-007); unresolved simple
 * names are therefore reported as coverage, not as errors, until the model reaches `tested`.
 */

export const PLATFORM_MODEL_VERSION = 'baseline-0.2';

/** Record data type methods (union over NAV 2009–2018). */
export const RECORD_METHODS = new Set([
  'ADDLINK', 'ASCENDING', 'CALCFIELDS', 'CALCSUMS', 'CHANGECOMPANY', 'CLEARMARKS', 'CONSISTENT', 'COPY', 'COPYFILTER',
  'COPYFILTERS', 'COPYLINKS', 'COUNT', 'COUNTAPPROX', 'CURRENTCOMPANY', 'CURRENTKEY', 'DELETE', 'DELETEALL',
  'DELETELINK', 'DELETELINKS', 'FIELDACTIVE', 'FIELDCAPTION', 'FIELDERROR', 'FIELDNAME', 'FIELDNO', 'FILTERGROUP',
  'FIND', 'FINDFIRST', 'FINDLAST', 'FINDSET', 'GET', 'GETFILTER', 'GETFILTERS', 'GETPOSITION', 'GETRANGEMAX',
  'GETRANGEMIN', 'GETVIEW', 'HASFILTER', 'HASLINKS', 'INIT', 'INSERT', 'ISEMPTY', 'ISTEMPORARY', 'LOCKTABLE', 'MARK',
  'MARKEDONLY', 'MODIFY', 'MODIFYALL', 'NEXT', 'READCONSISTENCY', 'READPERMISSION', 'RECORDID', 'RECORDLEVELLOCKING',
  'RENAME', 'RESET', 'SECURITYFILTERING', 'SETAUTOCALCFIELDS', 'SETCURRENTKEY', 'SETFILTER', 'SETPERMISSIONFILTER',
  'SETPOSITION', 'SETRANGE', 'SETRECFILTER', 'SETVIEW', 'TABLECAPTION', 'TABLENAME', 'TESTFIELD', 'TRANSFERFIELDS',
  'VALIDATE', 'WRITEPERMISSION',
]);

/**
 * Record methods whose arguments name fields of the receiver record (LNG-009). Value: indices of
 * field arguments, or 'all' for variadic field lists.
 */
export const RECORD_FIELD_ARGUMENTS: ReadonlyMap<string, number[] | 'all'> = new Map<string, number[] | 'all'>([
  ['SETRANGE', [0]],
  ['SETFILTER', [0]],
  ['GETFILTER', [0]],
  ['GETRANGEMIN', [0]],
  ['GETRANGEMAX', [0]],
  ['TESTFIELD', [0]],
  ['VALIDATE', [0]],
  ['FIELDCAPTION', [0]],
  ['FIELDERROR', [0]],
  ['FIELDNAME', [0]],
  ['FIELDNO', [0]],
  ['FIELDACTIVE', [0]],
  ['MODIFYALL', [0]],
  ['COPYFILTER', [0]],
  ['CALCFIELDS', 'all'],
  ['SETAUTOCALCFIELDS', 'all'],
  ['CALCSUMS', 'all'],
  ['SETCURRENTKEY', 'all'],
]);

export const CODEUNIT_METHODS = new Set(['RUN']);

/** Global system functions and implicit names (union over NAV 2009–2018, not profile-gated yet). */
export const GLOBAL_FUNCTIONS = new Set([
  'ABS', 'APPLICATIONPATH', 'ARRAYLEN', 'BINDSUBSCRIPTION', 'CALCDATE', 'CAPTIONCLASSTRANSLATE', 'CLEAR', 'CLEARALL',
  'CLEARLASTERROR', 'CLOSINGDATE', 'CODECOVERAGEINCLUDE', 'CODECOVERAGELOAD', 'CODECOVERAGELOG', 'CODECOVERAGEREFRESH',
  'COMMIT', 'COMPANYNAME', 'COMPRESSARRAY', 'CONFIRM', 'CONVERTSTR', 'COPYARRAY', 'COPYSTR', 'CREATEDATETIME',
  'CREATEENCRYPTIONKEY', 'CREATEGUID', 'CREATETOTALS', 'CURRENTCLIENTTYPE', 'CURRENTDATETIME', 'DATE2DMY', 'DATE2DWY',
  'DECRYPT', 'DEFAULTCLIENTTYPE', 'DELCHR', 'DELSTR', 'DMY2DATE', 'DT2DATE', 'DT2TIME', 'DWY2DATE', 'ENCRYPT',
  'ENCRYPTIONENABLED', 'ENCRYPTIONKEYEXISTS', 'ERROR', 'EVALUATE', 'EXPORTENCRYPTIONKEY', 'EXPORTOBJECTS', 'FORMAT',
  'GETDOTNETTYPE', 'GETLASTERRORCALLSTACK', 'GETLASTERRORCODE', 'GETLASTERRORTEXT', 'GETLASTERROROBJECT', 'GETURL',
  'GLOBALLANGUAGE', 'GUIALLOWED', 'HASHYPERLINK', 'HYPERLINK', 'IMPORTENCRYPTIONKEY', 'IMPORTOBJECTS',
  'IMPORTSTREAMWITHURLACCESS', 'INCSTR', 'INSSTR', 'ISCLEAR', 'ISNULL', 'ISNULLGUID', 'ISSERVICETIER',
  'ISSESSIONACTIVE', 'LOCKTIMEOUT', 'LOWERCASE', 'MAXSTRLEN', 'MESSAGE', 'NORMALDATE', 'PADSTR', 'POWER', 'RANDOM',
  'RANDOMIZE', 'ROUND', 'ROUNDDATETIME', 'SELECTLATESTVERSION', 'SELECTSTR', 'SERIALNUMBER', 'SERVICEINSTANCEID',
  'SESSIONID', 'SETSELECTIONFILTER', 'SHELL', 'SLEEP', 'STARTSESSION', 'STOPSESSION', 'STRCHECKSUM', 'STRLEN',
  'STRMENU', 'STRPOS', 'STRSUBSTNO', 'TEMPORARYPATH', 'TENANTID', 'TIME', 'TODAY', 'TOTAL', 'UNBINDSUBSCRIPTION',
  'UPPERCASE', 'USERID', 'USERSECURITYID', 'VARIABLEACTIVE', 'WINDOWSLANGUAGE', 'WORKDATE', 'ASSERTERROR',
]);

/** Implicit variables per object context. */
export const IMPLICIT_TABLE_VARIABLES = ['Rec', 'xRec', 'CurrFieldNo'];

/**
 * Object-type namespaces usable as receivers (`CODEUNIT.RUN`, `PAGE.RUNMODAL`, `REPORT.RUN`, ...) and
 * in `TYPE::"Name"` object references; `DATABASE::` names tables (S04).
 */
export const OBJECT_NAMESPACES = new Map<string, 'Table' | 'Codeunit' | 'Page' | 'Report' | 'XMLport' | 'Query' | 'Form' | 'Dataport' | 'MenuSuite'>([
  ['DATABASE', 'Table'],
  ['CODEUNIT', 'Codeunit'],
  ['PAGE', 'Page'],
  ['REPORT', 'Report'],
  ['XMLPORT', 'XMLport'],
  ['QUERY', 'Query'],
  ['FORM', 'Form'],
  ['DATAPORT', 'Dataport'],
]);
