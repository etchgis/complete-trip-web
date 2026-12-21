import {
  Box, Button, Center, Flex, FormControl, FormLabel,
  Heading, IconButton, Input, Text, VStack
} from '@chakra-ui/react';
import { CloseIcon } from '@chakra-ui/icons';
import { observer } from 'mobx-react-lite';
import { useStore } from '../../context/RootStore';
import useTranslation from '../../models/useTranslation';
import { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import rides, { GATE_REFUSAL_CODES } from '../../services/transport/rides';
import { getCurrentKioskConfig, getKioskOrganizationId, canSummonFromKiosk } from '../../models/kiosk-definitions';
import { TABLET_SCREEN_HEIGHT, isTabletKiosk, kioskHasOwnKeyboard } from '../../models/kiosk-layout';
import { checkServiceAvailability } from '../../hooks/useServiceAvailability';
import config from '../../config';
import { isWalkUpDemoActive } from '../../models/kiosk-walkup';
import { DEMO_TIMEOUT_MS } from '../../services/transport/demoRides';
import DemoBanner, { DEMO_BANNER_HEIGHT } from './DemoBanner';
import { BigKeyboardStyles, bigFormProps, getSizes, useVisualViewport, WalkUpLayoutStyles } from './walkUpLayout';

// Large touch targets, used when the form is opened from the name and phone choice.
const bigButton = { minH: isTabletKiosk ? '56px' : '64px', fontSize: '20px' };

// How long the kiosk waits for the ride request before it stops waiting. The
// request checks the rider's PIN, may book through the organization's booking
// system and then creates the ride, so it is given longer than a read. Past
// this the rider gets the screen back rather than a button that never comes
// out of its loading state.
export const RIDE_REQUEST_TIMEOUT_MS = 20000;

// Thrown when the ride request has not answered in time. It says nothing about
// whether the ride was created, which is the whole problem with it.
const NO_ANSWER = Symbol('ride request did not answer');

// What the rides service says when it refuses a booking. Anything else is
// reported as an unknown failure rather than guessed at.
export const requestErrorMessage = (t, e) => {
  // A gate refusal carries text written for the rider, so it is shown as is.
  if (GATE_REFUSAL_CODES.includes(e?.code) && e.message) return e.message;
  // The rides service answers 429 when a phone or an address has made too many tries.
  if (e?.status === 429) return t('tripWizard.popUpTooManyTries');
  const message = typeof e === 'string' ? e : e?.message;
  return message === 'invalid pin' || message === 'user not found for this phone number'
    ? t('tripWizard.popUpError')
    : t('tripWizard.popUpUnknownError');
};

// True when the ride request came back as still-in-progress or with an unknown
// outcome, so the same idempotency key can be retried instead of minting a new
// one that could book a second ride.
const isRetryable = (e) => e?.retryable === true;

/**
 * Modal component for summoning a shuttle with PIN and phone verification
 */
const ShuttleSummonModal = observer(({
  isOpen,
  onClose,
  onSuccess,
  kioskBottomHeight = 255,
  headerHeight = 60,
  pin,
  setPin,
  areaCode,
  setAreaCode,
  phone1,
  setPhone1,
  phone2,
  setPhone2,
  error,
  setError,
  // How long to wait for the ride request. A caller only sets this to make a
  // slow booking happen on demand.
  requestTimeoutMs = isWalkUpDemoActive() ? DEMO_TIMEOUT_MS : RIDE_REQUEST_TIMEOUT_MS,
  // Optional. When given, a Back button returns to the screen that opened this form.
  onBack
}) => {
  useVisualViewport(isOpen);
  const { ux, ui, activeInput, setKeyboardActiveInput, setKeyboardInputValue, getKeyboardInputValue, onScreenKeyboardInput, setKeyboardType } = useStore().uiStore;
  const { trip } = useStore();
  const { t } = useTranslation();
  
  const pinInputRef = useRef(null);
  const areaCodeRef = useRef(null);
  const phone1Ref = useRef(null);
  const phone2Ref = useRef(null);
  // Set from the first tap on Summon Shuttle until the request is done, so more
  // taps while it is out cannot send a second shuttle.
  const [summoning, setSummoning] = useState(false);
  const summoningRef = useRef(false);
  // The phone number of a ride request that stopped answering. The server may
  // have created that ride, so the rider is told before the button will book
  // another one.
  const [unconfirmed, setUnconfirmed] = useState(null);
  // A new number every time the form opens. It stands for the rider at the
  // kiosk right now. A ride request captures the value at the tap and a late
  // reply only acts on the form when the number still matches, so an earlier
  // rider's reply cannot touch a later rider's session.
  const sessionRef = useRef(0);
  // One idempotency key per booking intent. A fresh booking makes a new key; a
  // "Try again anyway" retry of the same booking reuses it, so the server can
  // tell a retry from a new ride and never books the same one twice. It is
  // cleared once the booking resolves or the rider books a different number.
  const intentKeyRef = useRef(null);

  useEffect(() => {
    if (ux !== 'kiosk' || !isOpen) return;

    // Update local state based on keyboard input changes
    const pinValue = getKeyboardInputValue('pin');
    const areaCodeValue = getKeyboardInputValue('areaCode');
    const phone1Value = getKeyboardInputValue('phone1');
    const phone2Value = getKeyboardInputValue('phone2');

    // Update all fields with their current values
    setPin(pinValue || '');
    setAreaCode(areaCodeValue || '');
    setPhone1(phone1Value || '');
    setPhone2(phone2Value || '');

  }, [onScreenKeyboardInput, ux, isOpen]);
  
  // Listen for active input changes and focus the appropriate field
  useEffect(() => {
    if (ux !== 'kiosk' || !isOpen) return;
    
    // Focus the appropriate field based on the active input
    setTimeout(() => {
      if (activeInput === 'pin' && pinInputRef.current) {
        pinInputRef.current.focus();
      } else if (activeInput === 'areaCode' && areaCodeRef.current) {
        areaCodeRef.current.focus();
      } else if (activeInput === 'phone1' && phone1Ref.current) {
        phone1Ref.current.focus();
      } else if (activeInput === 'phone2' && phone2Ref.current) {
        phone2Ref.current.focus();
      }
    }, 50);
  }, [activeInput, ux, isOpen]);

  const handleOpen = () => {
    // A fresh session for the rider now opening the form.
    sessionRef.current += 1;

    // Clear fields and set PIN as the active input when modal opens
    setPin('');
    setAreaCode('');
    setPhone1('');
    setPhone2('');
    // The button label and this warning both come from the unconfirmed state,
    // so they are shown or hidden together. Reopening keeps the warning while
    // that state stands, so the "Try again anyway" button always has its
    // "we couldn't confirm your ride" explanation beside it.
    setError(unconfirmed ? t('tripWizard.rideUnconfirmed') : '');
    setKeyboardActiveInput('pin');

    // TODO: make the keyboard type dynamic based on the input
    setKeyboardType('numeric');

    if (pinInputRef.current) {
      // Focus the PIN field after a brief delay to ensure the modal is fully rendered
      // The modal can close before this runs, which removes the field.
      setTimeout(() => {
        pinInputRef.current?.focus();
      }, 200);
    }
  };

  useEffect(() => {
    if (isOpen) {
      handleOpen();
    }
  }, [isOpen]);

  const handleSummonPress = async () => {
    if (summoningRef.current) return;
    // The address can change under an open form; a ride needs a real pickup spot.
    if (!canSummonFromKiosk()) return;
    if (pin.length !== 4 || areaCode.length !== 3 || phone1.length !== 3 || phone2.length !== 4) {
      setError(t('tripWizard.popUpError'));
      return;
    }
    const phone = `+1${areaCode}${phone1}${phone2}`;

    summoningRef.current = true;
    setSummoning(true);
    setError('');
    try {
      // This creates a ride for right now, and the rider may have spent minutes
      // on the destination, PIN and phone since tapping the shuttle, so the
      // shuttle is checked again here. Only a check that says it is running
      // lets the ride through. A failed or slow check, or a service with no
      // hours on record, is refused as unconfirmed rather than as closed.
      const verdict = await checkServiceAvailability(config.HDS_SERVICE_ID);
      if (verdict !== 'available') {
        setError(
          t(
            verdict === 'unavailable'
              ? 'routeList.shuttleNotAvailableTimeFrame'
              : 'tripWizard.shuttleUnconfirmed'
          )
        );
        return;
      }

      // Checked again because the address can change during the wait.
      if (!canSummonFromKiosk()) return;

      const organizationId = getKioskOrganizationId(),
        driverId = null,
        datetime = Date.now(),
        passengers = 1;

      const kioskConfig = getCurrentKioskConfig();
      const pickup = {
        title: kioskConfig?.displayName || 'Kiosk Location',
        address: kioskConfig?.pickupAddress || '',
        coordinates: kioskConfig?.pickupPoint ?
          [kioskConfig.pickupPoint.lng, kioskConfig.pickupPoint.lat] :
          [kioskConfig?.location.lng, kioskConfig?.location.lat],
      };
      const dropoff = {
        title: trip.request.destination.title,
        address: trip.request.destination.address,
        coordinates: [
          trip.request.destination.point.lng,
          trip.request.destination.point.lat
        ]
      };
      let timedOut = false;
      let timer;
      // The session that owns this request. If the form is closed and reopened
      // the session changes, and any reply to this request is then ignored.
      const session = sessionRef.current;
      // Reuse the key from an unconfirmed attempt so a retry dedupes; otherwise
      // start a new booking intent with a fresh key.
      if (!intentKeyRef.current) {
        intentKeyRef.current = uuidv4();
      }
      const idempotencyKey = intentKeyRef.current;
      const requested = rides.request(
        organizationId,
        datetime,
        'leave',
        pickup,
        dropoff,
        driverId,
        passengers,
        phone,
        pin,
        idempotencyKey
      );

      // The reply can still arrive after we have stopped waiting for it, and
      // it is the only thing that can say what became of the ride. A late
      // success is the rider's ride, so it is shown as one; a late failure
      // means no ride was created and the warning can go.
      requested.then(
        result => {
          if (!timedOut || sessionRef.current !== session) return;
          console.log('SUMMONED RESULT (late):', result);
          setUnconfirmed(null);
          intentKeyRef.current = null;
          setError('');
          onSuccess();
        },
        e => {
          if (!timedOut || sessionRef.current !== session) return;
          if (isRetryable(e)) {
            // The booking may still be recording. Keep the warning and the key
            // so a retry reuses it rather than creating a second ride.
            setError(t('tripWizard.rideProcessing'));
            return;
          }
          setUnconfirmed(null);
          intentKeyRef.current = null;
          setError(requestErrorMessage(t, e));
        }
      );

      try {
        const result = await Promise.race([
          requested,
          new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(NO_ANSWER), requestTimeoutMs);
          }),
        ]);
        if (sessionRef.current !== session) return;
        console.log('SUMMONED RESULT:', result);
        setUnconfirmed(null);
        intentKeyRef.current = null;
        onSuccess();
      } catch (e) {
        if (sessionRef.current !== session) return;
        if (e === NO_ANSWER) {
          // The request may have created the ride before the reply was lost.
          // Booking again without saying so would put the rider in two rides.
          timedOut = true;
          setUnconfirmed(phone);
          setError(t('tripWizard.rideUnconfirmed'));
        }
        else if (isRetryable(e)) {
          // A 409 or a dropped reply means the booking may still be recording.
          // Keep the intent key and warn the rider so the next tap retries the
          // same booking instead of creating a second ride.
          setUnconfirmed(phone);
          setError(t('tripWizard.rideProcessing'));
        }
        else {
          setUnconfirmed(null);
          intentKeyRef.current = null;
          setError(requestErrorMessage(t, e));
        }
      } finally {
        clearTimeout(timer);
      }
    } finally {
      summoningRef.current = false;
      setSummoning(false);
    }
  };

  // The warning belongs to the number that was booked with. It stays through a
  // close and reopen, which clears the fields, and only goes once another
  // whole number has been typed in.
  useEffect(() => {
    const typed = `+1${areaCode}${phone1}${phone2}`;
    if (unconfirmed && typed.length === 12 && typed !== unconfirmed) {
      setUnconfirmed(null);
      // A different number is a different booking, so the next tap starts a new
      // intent with its own key.
      intentKeyRef.current = null;
    }
  }, [unconfirmed, areaCode, phone1, phone2]);

  // Reset keyboard type to default when modal is closed
  useEffect(() => {
    if (!isOpen && ux === 'kiosk') {
      setKeyboardType('default');
    }
  }, [isOpen, ux]);

  // Create a focus trap to prevent tabbing outside the modal
  useEffect(() => {
    if (!isOpen || ux !== 'kiosk') return;

    // Handler for keyboard events to trap focus
    const handleKeyDown = (e) => {
      if (e.key === 'Tab') {
        e.preventDefault(); // Prevent default tab behavior

        // Define the focusable elements
        const focusableElements = [
          pinInputRef.current,
          areaCodeRef.current,
          phone1Ref.current,
          phone2Ref.current
        ].filter(Boolean);

        // Add the submit button to focusable elements
        const submitButton = document.querySelector('[data-test-id="summon-shuttle-button"]');
        if (submitButton) {
          focusableElements.push(submitButton);
        }

        // Add the close button to focusable elements
        const backButton = document.querySelector('[data-test-id="summon-back-button"]');
        if (backButton) {
          focusableElements.push(backButton);
        }

        const closeButton = document.querySelector('[data-test-id="shuttle-modal-close"]');
        if (closeButton) {
          focusableElements.push(closeButton);
        }

        if (focusableElements.length === 0) return;

        // Find the current focus index
        const currentIndex = focusableElements.indexOf(document.activeElement);

        // Calculate the next index based on shift key
        let nextIndex;
        if (e.shiftKey) {
          // If shift+tab, go to previous element or wrap to last
          nextIndex = currentIndex <= 0 ? focusableElements.length - 1 : currentIndex - 1;
        } else {
          // If tab, go to next element or wrap to first
          nextIndex = (currentIndex >= focusableElements.length - 1) ? 0 : currentIndex + 1;
        }

        // Focus the next element
        focusableElements[nextIndex].focus();
      }
    };

    // Add event listener for key presses
    document.addEventListener('keydown', handleKeyDown);

    // Clean up
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, ux]);

  if (!isOpen) return null;

  // A device with its own keyboard types straight into the fields, so each field
  // stores its own digits and moves on to the next field when full.
  const phoneFieldProps = (name, setValue, maxLength, nextName) => ({
    ...(kioskHasOwnKeyboard
      ? {
          inputMode: 'numeric',
          ...(name === 'pin' ? {} : { type: 'tel' }),
          onChange: e => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, maxLength);
            // The field must show the new digits right away, or the next key
            // press would be added to the old value.
            setValue(digits);
            setKeyboardActiveInput(name);
            setKeyboardInputValue(digits);
            if (digits.length === maxLength && nextName) {
              setKeyboardActiveInput(nextName);
            }
          },
        }
      : {}),
    ...(isTabletKiosk
      ? { letterSpacing: '2px', textAlign: 'center', px: 1 }
      : {}),
  });

  // On a tablet the form fills the screen so it can scroll while the keyboard is open.
  const tabletFormProps = isTabletKiosk
    ? {
        position: 'fixed',
        top: 0,
        left: 0,
        transform: 'none',
        h: TABLET_SCREEN_HEIGHT,
        w: '100%',
        paddingX: '24px',
        paddingTop: '56px',
        paddingBottom: '16px',
        // Auto margins on the form center it without cutting off its top when it
        // is taller than the space left by the keyboard.
        alignItems: 'flex-start',
        overflowY: 'auto',
        borderRadius: 0,
      }
    : {};

  // When this form is reached from the name and phone choice (it has a Back
  // button), the shared tablet and the large shared screen get the same larger
  // layout as the other walk-up screens.
  const sz = getSizes();
  const big = Boolean(onBack) && sz.big;
  const bigKeyboard = big && !kioskHasOwnKeyboard;
  const bigInput = big ? { size: 'lg', h: sz.inputH, fontSize: sz.input } : {};
  const bigProps = big ? bigFormProps(isWalkUpDemoActive() ? DEMO_BANNER_HEIGHT : 0, bigKeyboard) : {};

  return (
    <>
    <WalkUpLayoutStyles />
    <DemoBanner />
    {bigKeyboard && <BigKeyboardStyles />}
    <Flex
      background={'white'}
      position={'absolute'}
      zIndex={3}
      left="50%"
      transform="translate(-50%, -50%)"
      h="500px"
      w="700px"
      paddingX={'40px'}
      paddingTop={'110px'}
      paddingBottom={'60px'}
      borderRadius={'md'}
      boxShadow={'md'}
      {...tabletFormProps}
      {...bigProps}
      className="walkup-dialog"
      flexDirection="column"
      alignItems="stretch"
      justifyContent="flex-start"
      overflow="hidden"
      padding="0"
      height={isTabletKiosk ? 'var(--walkup-viewport-height, var(--walkup-fallback-height, 100vh))' : (bigProps.h || tabletFormProps.h || '500px')}
      top={isTabletKiosk ? 'var(--walkup-viewport-top, 0px)' : (bigProps.top || tabletFormProps.top || `${kioskBottomHeight + headerHeight + 20}px`)}
    >
      <IconButton
        className="walkup-close"
        onClick={onClose}
        aria-label={t('global.close')}
        icon={<CloseIcon />}
        pos={'absolute'}
        top={isWalkUpDemoActive() ? `${DEMO_BANNER_HEIGHT + 16}px` : 4}
        right={4}
        variant={'ghost'}
        minW={big ? sz.close : undefined}
        minH={big ? sz.close : undefined}
        fontSize={big ? '28px' : undefined}
        data-test-id="shuttle-modal-close"
      />
      <Box className="walkup-scroll" flex="1 1 auto" minH="0" overflowY="auto" w="100%">
      <Box
        w={isTabletKiosk || big ? '100%' : undefined}
        maxW={big ? sz.maxW : isTabletKiosk ? '500px' : undefined}
        m={big ? '0 auto' : isTabletKiosk ? 'auto' : undefined}
        mt={big ? 14 : 12}
        px={6}
      >
        <Text
          role="alert"
          style={isTabletKiosk || big ? { textAlign: 'center', color: 'red', marginBottom: '8px', fontSize: big ? sz.error : undefined } : {
            position: 'absolute',
            top: '40px',
            left: '70px',
            right: '70px',
            textAlign: 'center',
            color: 'red',
          }}
        >{error}</Text>
        <VStack spacing={big ? 6 : undefined}>
          <Heading as="h2" size={onBack ? 'lg' : 'md'} fontSize={big ? sz.heading : undefined} tabIndex={-1} sx={{ '&:focus, &:focus-visible': { outline: 'none !important', boxShadow: 'none !important' } }}>{t('walkUp.pinTitle')}</Heading>
          <Text
            fontSize={big ? sz.body : 'xl'}
            mb={'10px'}
          >{t('tripWizard.popUpTitle')}</Text>

          <FormControl mb={big ? '24px' : '20px'}>
            <FormLabel textAlign={'center'} fontSize={big ? sz.label : undefined} fontWeight={big ? 'bold' : undefined}>{t('tripWizard.popUpPin')}</FormLabel>
            <Center w={'100%'}>
              <Input
                type="password"
                w={big ? '240px' : '100px'}
                {...bigInput}
                letterSpacing={'10px'}
                name="pin"
                inputName="pin"
                ref={pinInputRef}
                onFocus={() => {
                  setKeyboardActiveInput('pin');
                }}
                value={pin}
                maxLength={4}
                autoComplete='off'
                {...phoneFieldProps('pin', setPin, 4, 'areaCode')}
              />
            </Center>
          </FormControl>

          <FormControl mb={big ? '48px' : '40px'}>
            <FormLabel textAlign={'center'} fontSize={big ? sz.label : undefined} fontWeight={big ? 'bold' : undefined}>{t('tripWizard.popUpPhone')}</FormLabel>
            <Center w={'100%'}>
              <Input
                type="number"
                w={big ? '210px' : '82px'}
                {...bigInput}
                letterSpacing={'10px'}
                name="areaCode"
                aria-label={t('walkUp.areaCode')}
                inputName="areaCode"
                ref={areaCodeRef}
                onFocus={() => {
                  setKeyboardActiveInput('areaCode');
                }}
                value={areaCode}
                maxLength={3}
                autoComplete='off'
                {...phoneFieldProps('areaCode', setAreaCode, 3, 'phone1')}
              />
              <Text mx={big ? '16px' : '10px'} fontSize={big ? sz.input : '28px'}>-</Text>
              <Input
                type="number"
                w={big ? '210px' : '82px'}
                {...bigInput}
                letterSpacing={'10px'}
                name="phone1"
                aria-label={t('walkUp.phoneFirst')}
                inputName="phone1"
                ref={phone1Ref}
                onFocus={() => {
                  setKeyboardActiveInput('phone1');
                }}
                value={phone1}
                maxLength={3}
                autoComplete='off'
                {...phoneFieldProps('phone1', setPhone1, 3, 'phone2')}
              />
              <Text mx={big ? '16px' : '10px'} fontSize={big ? sz.input : '28px'}>-</Text>
              <Input
                type="number"
                w={big ? '260px' : '100px'}
                {...bigInput}
                letterSpacing={'10px'}
                name="phone2"
                aria-label={t('walkUp.phoneLast')}
                inputName="phone2"
                ref={phone2Ref}
                onFocus={() => {
                  setKeyboardActiveInput('phone2');
                }}
                value={phone2}
                maxLength={4}
                autoComplete='off'
                {...phoneFieldProps('phone2', setPhone2, 4)}
              />
            </Center>
          </FormControl>

        </VStack>
      </Box>
      </Box>
      <VStack className="walkup-footer" flex="0 0 auto" w="100%" maxW={big ? sz.maxW : '500px'} mx="auto" px={6} pb={4} pt={2} spacing={2}>
          <Button
            variant={'brand'}
            width={'100%'}
            type='button'
            {...(big ? { minH: sz.buttonH, fontSize: sz.button } : onBack ? bigButton : {})}
            onClick={handleSummonPress}
            isLoading={summoning}
            data-test-id="summon-shuttle-button"
          >
            {t(
              unconfirmed
                ? 'tripWizard.summonShuttleRetry'
                : 'tripWizard.summonShuttle'
            )}
          </Button>
          {onBack && (
            <Button
              width={'100%'}
              type='button'
              {...(big ? { minH: sz.buttonH, fontSize: sz.button } : bigButton)}
              onClick={onBack}
              data-test-id="summon-back-button"
            >
              {t('walkUp.back')}
            </Button>
          )}
      </VStack>
    </Flex>
    </>
  );
});

export default ShuttleSummonModal;