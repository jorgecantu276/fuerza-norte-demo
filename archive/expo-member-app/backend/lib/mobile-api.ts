import { memberApiError, privateJson } from './member-api';
import { readStaffJson } from './staff-auth';

export const mobileJson = privateJson;
export const mobileApiError = memberApiError;
export const readMobileJson = readStaffJson;
