import { useEffect, useRef } from 'react';
import { Box, Button, Flex, Heading, IconButton, Input, Text, FormLabel } from '@chakra-ui/react';
import { CloseIcon, WarningIcon } from '@chakra-ui/icons';
import { observer } from 'mobx-react-lite';
import useTranslation from '../../models/useTranslation';
import { getCurrentKioskConfig } from '../../models/kiosk-definitions';
import { isTabletKiosk, kioskHasOwnKeyboard } from '../../models/kiosk-layout';
import { useStore } from '../../context/RootStore';
import { filterCodeInput, formatCode, getKioskPickupLine } from '../../services/device/kiosk-setup';
import { getSizes, useVisualViewport, WalkUpLayoutStyles } from './walkUpLayout';
import { useKioskSetup } from './useKioskSetup';

const ActionButton = ({ primary, ...props }) => {
  const sz = getSizes();
  return (
    <Button
      variant={primary ? 'brand' : 'outline'}
      type="button"
      minH={sz.buttonH}
      fontSize={sz.button}
      w="100%"
      whiteSpace="normal"
      h="auto"
      py={2}
      mb={2}
      {...props}
    />
  );
};

// Ignore manual close requests while the finger that opened the box is still down
// and for a moment after it lifts, so the tap sent on lifting cannot close the box.
const CLOSE_GUARD_MS = 800;

// The name the on-screen keyboard stores the code under.
const CODE_KEYBOARD_NAME = 'kioskSetupCode';

/**
 * The staff code box: one field for the code, then a short ready screen. A
 * refused code shows one plain line, clears the field, and the box stays open for another try until it sits unused.
 */
const KioskSetupDialog = observer(({ onClose, headerHeight = 60, holdGuard = null }) => {
  useVisualViewport(true);
  const { t } = useTranslation();
  const { screen, identity, code, setCode, submit, working, refused, refusedKind } = useKioskSetup({ onClose: onClose });
  const headingRef = useRef(null);
  const openedAt = useRef(null);
  const inputRef = useRef(null);

  // A kiosk with no keyboard of its own types through the on-screen keyboard,
  // which writes into the store, so point it at the code and copy the value here.
  const { ux, ui, setKeyboardActiveInput, setKeyboardInputValue, getKeyboardInputValue, onScreenKeyboardInput } = useStore().uiStore;
  const usesKeyboardStore = ux === 'kiosk' && !kioskHasOwnKeyboard;

  useEffect(() => {
    if (!usesKeyboardStore) return undefined;
    setKeyboardActiveInput(CODE_KEYBOARD_NAME);
    setKeyboardInputValue('');
    return () => {
      setKeyboardInputValue('');
      setKeyboardActiveInput('transitSearch');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usesKeyboardStore]);

  useEffect(() => {
    if (!usesKeyboardStore || screen !== 'code') return;
    const typed = getKeyboardInputValue(CODE_KEYBOARD_NAME) || '';
    setCode(typed);
    // The keyboard can type characters a code never has; keep only the good ones in the store too.
    const kept = filterCodeInput(typed);
    if (kept !== typed) setKeyboardInputValue(kept);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onScreenKeyboardInput, usesKeyboardStore]);

  // Empty the on-screen keyboard text after a refusal so staff start over.
  useEffect(() => {
    if (!refused) return;
    if (usesKeyboardStore) setKeyboardInputValue('');
    if (inputRef.current) inputRef.current.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refused]);

  useEffect(() => {
    openedAt.current = Date.now();
  }, []);

  const handleClose = () => {
    // A pointer that never reports being lifted must not lock the box shut, so it only counts for 20 s.
    const hold = holdGuard?.current;
    if (openedAt.current === null || (hold?.down && Date.now() - hold.downAt < 20000)) return;
    if (Date.now() - Math.max(openedAt.current, hold?.lastUpAt ?? 0) < CLOSE_GUARD_MS) return;
    if (onClose) onClose();
  };

  useEffect(() => {
    if (headingRef.current) headingRef.current.focus();
  }, [screen]);

  const sz = getSizes();
  const pickupLine = getKioskPickupLine(getCurrentKioskConfig(), ui?.language);

  let body;
  let actions;
  if (screen === 'ready') {
    body = (
      <>
        <Heading as="h2" id="kiosk-code-heading" size="lg" fontSize={sz.heading} ref={headingRef} tabIndex={-1} mb={3}
          sx={{ '&:focus, &:focus-visible': { outline: 'none !important', boxShadow: 'none !important' } }}>
          {t('walkUp.readyTitle')}
        </Heading>
        <Text fontSize={sz.body} mb={2}>{t('walkUp.readyKiosk', { name: identity?.label || '' })}</Text>
        {pickupLine && <Text fontSize={sz.body} mb={2}>{t('walkUp.readyPickup', { line: pickupLine })}</Text>}
      </>
    );
    actions = <ActionButton primary onClick={handleClose}>{t('walkUp.readyDone')}</ActionButton>;
  } else {
    body = (
      <Box w="100%" onKeyDown={(e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submit(); } }}>
        <FormLabel htmlFor="kiosk-code" fontSize={sz.label}>{t('walkUp.codeLabel')}</FormLabel>
        <Input
          id="kiosk-code"
          ref={inputRef}
          value={formatCode(code)}
          onChange={(e) => setCode(e.target.value)}
          isDisabled={working}
          autoFocus
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          inputMode="text"
          fontSize={sz.input}
          h={sz.inputH}
          letterSpacing="0.15em"
        />
        <Box role="alert" aria-live="assertive" mt={3}>
          {refused && (
            <Text color="red.600" fontSize={sz.error} fontWeight="bold">
              <WarningIcon mr={2} aria-label={t('walkUp.error')} />
              {t({ connection: 'walkUp.codeNoConnection', tooMany: 'walkUp.codeTooMany' }[refusedKind] || 'walkUp.codeRefused')}
            </Text>
          )}
        </Box>
      </Box>
    );
    actions = <ActionButton primary onClick={submit} isDisabled={working}>{t('walkUp.codeOk')}</ActionButton>;
  }

  const dialogProps = isTabletKiosk
    ? { position: 'fixed', top: 'var(--walkup-viewport-top, 0px)', left: 0, w: '100%', borderRadius: 0,
        height: 'var(--walkup-viewport-height, var(--walkup-fallback-height, 100vh))' }
    : { position: 'absolute', top: `${headerHeight + 10}px`, left: '50%', transform: 'translateX(-50%)',
        h: '700px', w: '700px', borderRadius: 'md' };

  return (
    <>
      <WalkUpLayoutStyles />
      <Flex
        role="dialog"
        aria-modal="true"
        aria-labelledby={screen === 'ready' ? 'kiosk-code-heading' : undefined}
        aria-label={screen === 'ready' ? undefined : t('walkUp.codeLabel')}
        onKeyDown={(e) => { if (e.key === 'Escape') handleClose(); }}
        background="white"
        zIndex={3}
        boxShadow="md"
        className="walkup-dialog"
        flexDirection="column"
        overflow="hidden"
        {...dialogProps}
       
      >
        <IconButton
          className="walkup-close"
          onClick={handleClose}
          aria-label={t('global.close')}
          icon={<CloseIcon />}
          pos="absolute"
          top={4}
          right={4}
          variant="ghost"
          minW={sz.close}
          minH={sz.close}
        />
        <Box className="walkup-scroll" flex="1 1 auto" minH="0" overflowY="auto" w="100%">
          <Box w="100%" maxW={sz.maxW} mx="auto" px={6} pt={sz.big ? 20 : 14}>
            {body}
          </Box>
        </Box>
        <Box className="walkup-footer" flex="0 0 auto" w="100%" maxW={sz.maxW} mx="auto" px={6} pb={4} pt={2}>
          {actions}
        </Box>
      </Flex>
    </>
  );
});

// The box is mounted only while it is open, so what was typed is gone when
// it closes and the next person starts with an empty field.
const KioskSetupScreen = ({ isOpen, ...props }) => (isOpen ? <KioskSetupDialog {...props} /> : null);

export default KioskSetupScreen;
