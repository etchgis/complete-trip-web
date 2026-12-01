import { useEffect, useRef } from 'react';
import { Box, Button, Flex, Heading, IconButton, Input, Link, Text, FormLabel } from '@chakra-ui/react';
import { CloseIcon, WarningIcon } from '@chakra-ui/icons';
import { observer } from 'mobx-react-lite';
import useTranslation from '../../models/useTranslation';
import { getCurrentKioskConfig } from '../../models/kiosk-definitions';
import { isTabletKiosk } from '../../models/kiosk-layout';
import { formatCode, getKioskPickupLine } from '../../services/device/kiosk-setup';
import config from '../../config';
import { getSizes, useVisualViewport, WalkUpLayoutStyles } from './walkUpLayout';
import { useKioskSetup } from './useKioskSetup';

const ERROR_TEXT = {
  invalid: 'setupInvalid',
  used: 'setupUsed',
  expired: 'setupExpired',
  canceled: 'setupCanceled',
  tooMany: 'setupTooMany',
  paused: 'setupPaused',
  network: 'setupNetwork',
  storage: 'setupStorage',
};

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

/**
 * The kiosk's own setup screens: type the setup code, the ready screen, and
 * the removed screen. The PIN choice stays on the code and removed screens.
 */
const KioskSetupDialog = observer(({ onClose, onStart, onChoosePin, headerHeight = 60 }) => {
  const isOpen = true;
  useVisualViewport(isOpen);
  const { t } = useTranslation();
  const { screen, identity, code, setCode, submit, working, errorKind, canSubmit, setUpAgain } = useKioskSetup();
  const headingRef = useRef(null);

  useEffect(() => {
    if (isOpen && headingRef.current) headingRef.current.focus();
  }, [isOpen, screen]);

  const sz = getSizes();
  const helpPhone = config.CALL_CENTER_PHONE;
  const pickupLine = getKioskPickupLine(getCurrentKioskConfig());

  const heading = (text) => (
    <Heading as="h2" id="kiosk-setup-heading" size="lg" fontSize={sz.heading} ref={headingRef} tabIndex={-1} mb={3}
      sx={{ '&:focus, &:focus-visible': { outline: 'none !important', boxShadow: 'none !important' } }}>
      {text}
    </Heading>
  );

  let title = t('walkUp.setupTitle');
  let body;
  let actions;
  if (screen === 'ready') {
    title = t('walkUp.readyTitle');
    body = (
      <>
        <Text fontSize={sz.body} mb={2}>{t('walkUp.readyKiosk', { name: identity?.label || '' })}</Text>
        {pickupLine && <Text fontSize={sz.body} mb={2}>{t('walkUp.readyPickup', { line: pickupLine })}</Text>}
      </>
    );
    actions = <ActionButton primary onClick={onStart}>{t('walkUp.readyStart')}</ActionButton>;
  } else if (screen === 'removed') {
    title = t('walkUp.removedText');
    body = null;
    // The help phone sits with the buttons so a short screen never scrolls it out of sight.
    actions = (
      <>
        {helpPhone?.display && (
          <Text fontSize={sz.body} mb={2}>
            {t('walkUp.helpPhone')}{' '}
            <Link href={`tel:${helpPhone.tel}`} aria-label={t('walkUp.helpPhoneLabel', { phone: helpPhone.display })}
              color="blue.700" fontWeight="bold" textDecoration="underline">
              {helpPhone.display}
            </Link>
          </Text>
        )}
        <ActionButton primary onClick={setUpAgain}>{t('walkUp.setupAgain')}</ActionButton>
        <ActionButton onClick={onChoosePin}>{t('walkUp.havePin')}</ActionButton>
      </>
    );
  } else {
    body = (
      <Box w="100%" onKeyDown={(e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submit(); } }}>
        <Text fontSize={sz.body} mb={sz.gap}>{t('walkUp.setupText')}</Text>
        <FormLabel htmlFor="kiosk-setup-code" fontSize={sz.label}>{t('walkUp.setupCodeLabel')}</FormLabel>
        <Input
          id="kiosk-setup-code"
          value={formatCode(code)}
          onChange={(e) => setCode(e.target.value)}
          isDisabled={working}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          inputMode="text"
          fontSize={sz.input}
          h={sz.inputH}
          letterSpacing="0.15em"
        />
        {errorKind && (
          <Box role="alert" aria-live="assertive" mt={3}>
            <Text color="red.600" fontSize={sz.error} fontWeight="bold">
              <WarningIcon mr={2} aria-label={t('walkUp.error')} />
              {t(`walkUp.${ERROR_TEXT[errorKind]}`)}
            </Text>
          </Box>
        )}
        <Box role="status" aria-live="polite" fontSize={sz.body} fontWeight="bold" mt={2}>
          {working ? t('walkUp.setupWorking') : ''}
        </Box>
      </Box>
    );
    actions = (
      <>
        <ActionButton primary onClick={submit} isDisabled={!canSubmit}>{t('walkUp.setupButton')}</ActionButton>
        <ActionButton onClick={onChoosePin}>{t('walkUp.havePin')}</ActionButton>
      </>
    );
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
        aria-labelledby="kiosk-setup-heading"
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
          onClick={onClose}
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
            {heading(title)}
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

// The dialog is mounted only while it is open, so what was typed is gone when
// it closes and the next person starts with an empty field.
const KioskSetupScreen = ({ isOpen, ...props }) => (isOpen ? <KioskSetupDialog {...props} /> : null);

export default KioskSetupScreen;
