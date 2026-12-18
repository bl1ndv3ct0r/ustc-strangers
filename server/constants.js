'use strict';

/**
 * Shared server-side constants. Department values are the canonical IDs used
 * in Socket.IO payloads and stored transiently in memory.
 */

const DEPARTMENTS = Object.freeze([
  { value: 'any', label: 'Any Dept' },
  { value: 'cse', label: 'CSE' },
  { value: 'eee', label: 'EEE' },
  { value: 'pharmacy', label: 'Pharmacy' },
  { value: 'bbtech', label: 'BBTech' },
  { value: 'english', label: 'English' },
  { value: 'bba', label: 'BBA' }
]);

// "none" means the user chose not to share their own department.
const OWN_DEPARTMENTS = Object.freeze([
  { value: 'none', label: 'Prefer not to say' },
  ...DEPARTMENTS.filter((department) => department.value !== 'any')
]);

const DEPARTMENT_VALUES = new Set(DEPARTMENTS.map((department) => department.value));
const OWN_DEPARTMENT_VALUES = new Set(OWN_DEPARTMENTS.map((department) => department.value));

function departmentLabel(value) {
  const found = DEPARTMENTS.find((department) => department.value === value);
  return found ? found.label : null;
}

function ownDepartmentLabel(value) {
  const found = OWN_DEPARTMENTS.find((department) => department.value === value);
  return found ? found.label : null;
}

module.exports = {
  DEPARTMENTS,
  OWN_DEPARTMENTS,
  DEPARTMENT_VALUES,
  OWN_DEPARTMENT_VALUES,
  departmentLabel,
  ownDepartmentLabel
};
