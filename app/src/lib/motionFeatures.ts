/**
 * Motion's animation engine — drag (the hero), layout and shared-layout
 * animations (the category pill, segmented controls) included — loaded after
 * the first screen rather than with it (App.tsx's LazyMotion): the app's
 * components are `m.*`, which render at once and animate once this is in.
 * It was ~130 KB of the startup bundle that every launch parsed before
 * drawing anything.
 */
export { domMax as default } from 'framer-motion'
