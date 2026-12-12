/**
 * Baseline built-in model shared by all RTC profiles. Status: experimental — compiled from the
 * documented C/AL function reference, not yet differentiated per profile (S05 adds version gates).
 * Unknown built-ins must never become "missing user function" errors (LNG-007); unresolved simple
 * names are therefore reported as coverage, not as errors, until the model reaches `tested`.
 */

export const PLATFORM_MODEL_VERSION = 'baseline-0.13';

/** Record data type methods (union over NAV 2009–2018). */
export const RECORD_METHODS = new Set([
  'ADDLINK', 'ASCENDING', 'CALCFIELDS', 'CALCSUMS', 'CHANGECOMPANY', 'CLEARMARKS', 'CONSISTENT', 'COPY', 'COPYFILTER',
  'COPYFILTERS', 'COPYLINKS', 'COUNT', 'COUNTAPPROX', 'CURRENTCOMPANY', 'CURRENTKEY', 'DELETE', 'DELETEALL',
  'DELETELINK', 'DELETELINKS', 'FIELDACTIVE', 'FIELDCAPTION', 'FIELDERROR', 'FIELDNAME', 'FIELDNO', 'FILTERGROUP',
  'FIND', 'FINDFIRST', 'FINDLAST', 'FINDSET', 'GET', 'GETFILTER', 'GETFILTERS', 'GETPOSITION', 'GETRANGEMAX',
  'GETRANGEMIN', 'GETVIEW', 'HASFILTER', 'HASLINKS', 'INIT', 'INSERT', 'ISEMPTY', 'ISTEMPORARY', 'LOCKTABLE', 'MARK',
  'MARKEDONLY', 'MODIFY', 'MODIFYALL', 'NEXT', 'READCONSISTENCY', 'READPERMISSION', 'RECORDID', 'RECORDLEVELLOCKING',
  'RENAME', 'RESET', 'SECURITYFILTERING', 'SETASCENDING', 'GETASCENDING', 'SETAUTOCALCFIELDS', 'SETCURRENTKEY', 'SETFILTER', 'SETPERMISSIONFILTER',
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
  ['SETASCENDING', [0]],
  ['GETASCENDING', [0]],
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
  // 0.3: classic (NAV 4.0–2009) file, automation and connection functions, needed since unknown
  // names in tables and codeunits are errors (CAL0116).
  'BEEP', 'CANLOADTYPE', 'COPY', 'CREATE', 'CURRENTEXECUTIONMODE', 'CURRENTTRANSACTIONTYPE', 'DOWNLOAD',
  'DOWNLOADFROMSTREAM', 'ENVIRON', 'ERASE', 'EXISTS', 'FILE', 'GETDEFAULTTABLECONNECTION', 'RECORDLEVELLOCKING',
  'REGISTERTABLECONNECTION', 'RENAME', 'SETDEFAULTTABLECONNECTION', 'UNREGISTERTABLECONNECTION', 'UPLOAD',
  'UPLOADINTOSTREAM', 'YIELD',
  // 0.3.1: classic variant/stream/stamp functions found on a NAV 4.0 SP3 repository (N1b)
  'CONTEXTURL', 'COPYSTREAM', 'DATI2VARIANT', 'GETSTAMP', 'SETSTAMP', 'VARIANT2DATE', 'VARIANT2TIME',
  // 0.3.2: namespaces of system functions (DIALOG.CONFIRM, DIALOG.STRMENU, SYSTEM.ENVIRON)
  'DIALOG', 'SYSTEM',
  // 0.3.5: NAV 2013–2018 functions, namespaces and the BREAK statement found on a large NAV 2016 export
  'BREAK', 'DEBUGGER', 'SESSION', 'TASKSCHEDULER', 'NAVAPP', 'PRODUCTNAME', 'COMPANYPROPERTY', 'SID',
  'DELETEENCRYPTIONKEY', 'EXPORTDATA', 'IMPORTDATA', 'GETDOCUMENTURL', 'SENDTRACETAG', 'GETEXECUTIONCONTEXT',
  // 0.3.6: user, company and connection functions; DATABASE as receiver (DATABASE.USERSECURITYID)
  'HASTABLECONNECTION', 'CHANGEUSERPASSWORD', 'SETUSERPASSWORD', 'DATAFILEINFORMATION', 'COPYCOMPANY',
  'LASTUSEDROWVERSION', 'MINIMUMACTIVEROWVERSION', 'DATABASE',
]);

/**
 * Argument count [min, max] of system functions, used only to decide whether a call with the
 * name of an own procedure can be the system function (0.3.6). Functions not listed are not checked.
 */
export const GLOBAL_FUNCTION_ARITY: ReadonlyMap<string, readonly [number, number]> = new Map<string, readonly [number, number]>([
  ['ABS', [1, 1]], ['CALCDATE', [1, 2]], ['CLEAR', [1, 1]], ['CLEARALL', [0, 0]], ['CLOSINGDATE', [1, 1]],
  ['COMMIT', [0, 0]], ['COMPANYNAME', [0, 0]], ['CONFIRM', [1, Infinity]], ['CONVERTSTR', [3, 3]],
  ['COPYSTR', [2, 3]], ['CREATEDATETIME', [2, 2]], ['CREATEGUID', [0, 0]], ['CURRENTDATETIME', [0, 0]],
  ['DATE2DMY', [2, 2]], ['DATE2DWY', [2, 2]], ['DELCHR', [1, 3]], ['DELSTR', [2, 3]], ['DMY2DATE', [1, 3]],
  ['DT2DATE', [1, 1]], ['DT2TIME', [1, 1]], ['DWY2DATE', [1, 3]], ['ERROR', [1, Infinity]], ['EVALUATE', [2, 3]],
  ['FORMAT', [1, 3]], ['GUIALLOWED', [0, 0]], ['INCSTR', [1, 1]], ['INSSTR', [3, 3]], ['ISNULLGUID', [1, 1]],
  ['LOWERCASE', [1, 1]], ['MAXSTRLEN', [1, 1]], ['MESSAGE', [1, Infinity]], ['NORMALDATE', [1, 1]],
  ['PADSTR', [2, 3]], ['POWER', [2, 2]], ['RANDOM', [1, 1]], ['RANDOMIZE', [0, 1]], ['ROUND', [1, 3]],
  ['SELECTSTR', [2, 2]], ['SLEEP', [1, 1]], ['STRCHECKSUM', [1, 3]], ['STRLEN', [1, 1]], ['STRMENU', [1, 3]],
  ['STRPOS', [2, 2]], ['STRSUBSTNO', [1, Infinity]], ['TIME', [0, 0]], ['TODAY', [0, 0]], ['UPPERCASE', [1, 1]],
  ['USERID', [0, 0]], ['WORKDATE', [0, 1]], ['COPYARRAY', [3, 4]], ['COMPRESSARRAY', [1, 1]], ['ARRAYLEN', [1, 2]],
]);

/**
 * System option types used as `TYPE::Member` (NAV 2013–2018). Members are not checked: the lists
 * differ between versions (0.3.5).
 */
export const SYSTEM_OPTION_TYPES = new Set([
  'CLIENTTYPE', 'DEFAULTLAYOUT', 'REPORTFORMAT', 'TABLECONNECTIONTYPE', 'OBJECTTYPE', 'TRANSACTIONTYPE',
  'TEXTENCODING', 'SECURITYFILTER', 'EXECUTIONMODE', 'EXECUTIONCONTEXT', 'DATASCOPE', 'NOTIFICATIONSCOPE',
  'VERBOSITY', 'DATACLASSIFICATION', 'PAGEBACKGROUNDTASKERROR', 'FIELDCLASS', 'FIELDTYPE', 'PERMISSIONOBJECTTYPE',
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

/**
 * Argument count [min, max] of well-documented record methods (S05, LNG-008/LNG-009). Methods not
 * listed are not arity-checked. `Infinity` = variadic.
 */
export const RECORD_METHOD_ARITY: ReadonlyMap<string, readonly [number, number]> = new Map<string, readonly [number, number]>([
  ['SETRANGE', [1, 3]],
  ['SETFILTER', [2, 12]],
  ['GETFILTER', [1, 1]],
  ['GETRANGEMIN', [1, 1]],
  ['GETRANGEMAX', [1, 1]],
  ['TESTFIELD', [1, 2]],
  ['VALIDATE', [1, 2]],
  ['FIELDERROR', [1, 2]],
  ['FIELDCAPTION', [1, 1]],
  ['FIELDNAME', [1, 1]],
  ['FIELDNO', [1, 1]],
  ['MODIFYALL', [2, 3]],
  ['CALCFIELDS', [1, Infinity]],
  ['CALCSUMS', [1, Infinity]],
  ['SETCURRENTKEY', [1, Infinity]],
  ['RESET', [0, 0]],
  ['INIT', [0, 0]],
  ['COUNT', [0, 0]],
  ['ISEMPTY', [0, 0]],
  ['FINDFIRST', [0, 0]],
  ['FINDLAST', [0, 0]],
  ['FINDSET', [0, 2]],
  ['FIND', [0, 1]],
  ['NEXT', [0, 1]],
  ['DELETE', [0, 1]],
  ['INSERT', [0, 1]],
  ['SETRECFILTER', [0, 0]],
  ['CLEARMARKS', [0, 0]],
  ['MARKEDONLY', [0, 1]],
  ['MARK', [0, 1]],
  ['LOCKTABLE', [0, 2]],
  ['COPY', [1, 2]],
  ['DELETEALL', [0, 1]],
  ['MODIFY', [0, 1]],
  ['TABLENAME', [0, 0]],
  ['TABLECAPTION', [0, 0]],
  ['COPYFILTER', [2, 2]],
  ['COPYFILTERS', [1, 1]],
  ['TRANSFERFIELDS', [1, 2]],
  ['SETASCENDING', [2, 2]],
  ['GETASCENDING', [1, 1]],
]);

/** Query methods whose first argument names a column or filter of the query (0.3.5). */
export const QUERY_COLUMN_METHODS = new Set(['SETFILTER', 'SETRANGE', 'GETFILTER', 'COLUMNCAPTION', 'COLUMNNAME', 'COLUMNNO']);

/**
 * Methods of Page/Report/XMLport/Query variables (S05). These lists are not exhaustive; an unknown
 * member of such a variable is reported as an analysis boundary, never as an error.
 */
export const OBJECT_VARIABLE_METHODS: Readonly<Record<'Page' | 'Report' | 'XMLport' | 'Query' | 'Form' | 'Dataport', ReadonlySet<string>>> = {
  Page: new Set(['RUN', 'RUNMODAL', 'SETRECORD', 'GETRECORD', 'SETTABLEVIEW', 'SETSELECTIONFILTER', 'LOOKUPMODE', 'EDITABLE', 'CLOSE', 'UPDATE', 'SAVERECORD', 'ACTIVATE', 'OBJECTID', 'CAPTION']),
  Form: new Set(['RUN', 'RUNMODAL', 'SETRECORD', 'GETRECORD', 'SETTABLEVIEW', 'SETSELECTIONFILTER', 'LOOKUPMODE', 'EDITABLE', 'CLOSE', 'UPDATE', 'SAVERECORD', 'ACTIVATE', 'OBJECTID', 'CAPTION']),
  Report: new Set(['RUN', 'RUNMODAL', 'SETTABLEVIEW', 'USEREQUESTPAGE', 'USEREQUESTFORM', 'SAVEASPDF', 'SAVEASEXCEL', 'SAVEASWORD', 'SAVEASXML', 'SAVEAS', 'EXECUTE', 'PRINT', 'PREVIEW', 'RUNREQUESTPAGE', 'OBJECTID', 'DEFAULTLAYOUT', 'WORDXMLPART', 'BREAK', 'QUIT', 'SKIP']),
  XMLport: new Set(['RUN', 'IMPORT', 'EXPORT', 'SETTABLEVIEW', 'SETSOURCE', 'SETDESTINATION', 'FILENAME', 'TEXTENCODING', 'BREAK', 'BREAKUNBOUND', 'QUIT', 'SKIP', 'CURRENTPATH']),
  Query: new Set(['OPEN', 'READ', 'CLOSE', 'SETFILTER', 'SETRANGE', 'GETFILTER', 'GETFILTERS', 'SAVEASXML', 'SAVEASCSV', 'TOPNUMBEROFROWS', 'COLUMNCAPTION', 'COLUMNNAME', 'COLUMNNO', 'SECURITYFILTERING']),
  Dataport: new Set(['RUN', 'RUNMODAL', 'IMPORT', 'FILENAME', 'SETTABLEVIEW', 'BREAK', 'QUIT', 'SKIP']),
};

/** Methods of complex simple types, by type name (0.3.9, B12). Names only; arguments are not checked. */
/**
 * Result types of system functions and record methods used as values (0.3.10, B7: type checks).
 * Only results that do not depend on the arguments; anything else stays of unknown type.
 */
const results = (type: string, names: string): [string, string][] => names.split(' ').map((n) => [n, type]);
export const GLOBAL_FUNCTION_RESULT: ReadonlyMap<string, string> = new Map([
  ...results('TEXT', 'COPYSTR UPPERCASE LOWERCASE DELCHR DELSTR INSSTR CONVERTSTR PADSTR SELECTSTR INCSTR FORMAT STRSUBSTNO COMPANYNAME USERID'),
  ...results('INTEGER', 'STRLEN STRPOS MAXSTRLEN DATE2DMY DATE2DWY'),
  ...results('DATE', 'TODAY WORKDATE CALCDATE DMY2DATE DWY2DATE CLOSINGDATE NORMALDATE DT2DATE'),
  ...results('TIME', 'TIME DT2TIME'),
  ...results('DATETIME', 'CURRENTDATETIME CREATEDATETIME'),
  ...results('BOOLEAN', 'CONFIRM GUIALLOWED'),
]);
export const RECORD_METHOD_RESULT: ReadonlyMap<string, string> = new Map([
  ...results('BOOLEAN', 'FIND FINDFIRST FINDLAST FINDSET GET INSERT MODIFY DELETE RENAME ISEMPTY HASFILTER ISTEMPORARY WRITEPERMISSION READPERMISSION'),
  ...results('INTEGER', 'COUNT COUNTAPPROX NEXT FIELDNO'),
  ...results('TEXT', 'TABLENAME TABLECAPTION GETFILTER GETFILTERS FIELDCAPTION FIELDNAME GETVIEW CURRENTKEY'),
]);
/** Simple types without any methods: `Flag.FINDSET` on a Boolean is an error (CAL0120). */
export const TYPES_WITHOUT_METHODS: ReadonlySet<string> = new Set(['BOOLEAN', 'INTEGER', 'DECIMAL', 'BIGINTEGER', 'DATE', 'TIME', 'DATETIME']);

export const SIMPLE_TYPE_METHODS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['DIALOG', new Set(['OPEN', 'UPDATE', 'CLOSE', 'INPUT', 'HIDESUBSEQUENTDIALOGS', 'LOGERROR'])],
  [
    'FILE',
    new Set([
      'OPEN', 'CLOSE', 'CREATE', 'READ', 'WRITE', 'SEEK', 'POS', 'LEN', 'TRUNC', 'TEXTMODE', 'WRITEMODE', 'QUERYREPLACE',
      'CREATEINSTREAM', 'CREATEOUTSTREAM', 'CREATETEMPFILE', 'NAME', 'RENAME', 'ERASE', 'EXISTS', 'COPY', 'GETSTAMP',
      'SETSTAMP', 'ISPATHTEMPORARY', 'UPLOAD', 'DOWNLOAD', 'UPLOADINTOSTREAM', 'DOWNLOADFROMSTREAM', 'VIEW',
      'VIEWFROMSTREAM', 'ENVIRONMENT', 'CLIENTTEMPFILENAME',
    ]),
  ],
  ['BIGTEXT', new Set(['ADDTEXT', 'GETSUBTEXT', 'LENGTH', 'READ', 'TEXTPOS', 'WRITE'])],
  ['INSTREAM', new Set(['READ', 'READTEXT', 'EOS'])],
  ['OUTSTREAM', new Set(['WRITE', 'WRITETEXT'])],
]);
