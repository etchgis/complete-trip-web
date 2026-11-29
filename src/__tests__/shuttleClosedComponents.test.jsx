// @vitest-environment jsdom
import React, { useEffect, useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider } from '@chakra-ui/react';
import { MemoryRouter } from 'react-router-dom';
import { isHydrated, stopPersisting } from 'mobx-persist-store';
import { when } from 'mobx';
import RootStore, { StoreProvider } from '../context/RootStore';
import ShuttleSummonModal from '../components/VerticalTripPlan/ShuttleSummonModal';
import { TransitRoutes } from '../components/TransitRoutes/TransitRoutes';
import config from '../config';

vi.mock('../services/transport/shuttle', () => ({ default: { availability: () => Promise.resolve({ isAvailable: false, reason: 'outside_hours' }) } }));
const wrap = (store, child) => <MemoryRouter><StoreProvider store={store}><ChakraProvider>{child}</ChakraProvider></StoreProvider></MemoryRouter>;
const expected = 'The shuttle is closed now.';
afterEach(() => { cleanup(); localStorage.clear(); });

function Summon() {
  const [error, setError] = useState('');
  const [pin, setPin] = useState('1234');
  const [areaCode, setAreaCode] = useState('716');
  const [phone1, setPhone1] = useState('555');
  const [phone2, setPhone2] = useState('0100');
  useEffect(() => { setPin('1234'); setAreaCode('716'); setPhone1('555'); setPhone2('0100'); }, []);
  return <ShuttleSummonModal isOpen onClose={() => {}} onSuccess={() => {}} {...{ error, setError, pin, setPin, areaCode, setAreaCode, phone1, setPhone1, phone2, setPhone2 }} />;
}

test('summon shows the closed answer without the old message or a phone number in the notice', async () => {
  const store = new RootStore();
  store.uiStore.setUX('webapp');
  render(wrap(store, <Summon />));
  fireEvent.click(screen.getByRole('button', { name: 'Summon Shuttle' }));
  const notice = await screen.findByText(expected);
  expect(notice.textContent).not.toMatch(/\d{3}[-. ]?\d{3}/);
  expect(screen.queryByText('Sorry, but this shuttle is not available at this time.')).toBeNull();
});

test('the shuttle tile shows the closed answer without a phone number', async () => {
  const store = new RootStore();
  await when(() => isHydrated(store.uiStore));
  store.uiStore.setUX('kiosk');
  store.mapStore.setMapState('routesLoading', false);
  store.mapStore.setMapState('routes', [{ mode: 'shuttle', service: config.HDS_SERVICE_ID, name: 'NFTA Community Shuttle' }]);
  render(wrap(store, <TransitRoutes onShuttlePress={() => {}} />));
  fireEvent.click(screen.getByTestId('map-route-list-button'));
  await screen.findByLabelText('Close modal');
  const notices = await screen.findAllByText(expected);
  const notice = notices[notices.length - 1];
  expect(notice.textContent).not.toMatch(/\d{3}[-. ]?\d{3}/);
  expect(screen.queryByText('Sorry, but this shuttle is not available at this time.')).toBeNull();
});

test('the kiosk shows a closure before the rider starts a trip', async () => {
  const store = new RootStore();
  await when(() => isHydrated(store.uiStore));
  store.uiStore.setUX('kiosk');
  render(wrap(store, <TransitRoutes onShuttlePress={() => {}} />));
  expect(await screen.findByText(expected)).toBeTruthy();
  expect(screen.queryByText('No trips found.')).toBeNull();
  stopPersisting(store.uiStore);
});
