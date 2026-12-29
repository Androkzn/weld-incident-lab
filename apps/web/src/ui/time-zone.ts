import { createContext, useContext } from 'react'

/**
 * The shop's time zone. Every date on screen is in it, whoever is looking and from where: "the weld
 * at 14:05" has to mean the same thing to the engineer on site and to an auditor elsewhere.
 */
export const TimeZoneContext = createContext('UTC')

export const useTimeZone = (): string => useContext(TimeZoneContext)
