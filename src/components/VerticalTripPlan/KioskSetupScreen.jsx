import { useEffect, useRef } from 'react';
import { Box, Button, Flex, Heading, IconButton, Input, Text, FormLabel } from '@chakra-ui/react';
import { CloseIcon, WarningIcon } from '@chakra-ui/icons';
import { observer } from 'mobx-react-lite';
import useTranslation from '../../models/useTranslation';
import { getCurrentKioskConfig } from '../../models/kiosk-definitions';
import { isTabletKiosk } from '../../models/kiosk-layout';
import { formatCode, getKioskPickupLine } from '../../services/device/kiosk-setup';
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

/**
 * The staff code box: one field for the code, then a short ready screen. A
 * refused code shows one plain line and the box closes by itself.
 */
const KioskSetupDialog = observer(({ onClose, headerHeight = 60 }) => {
  useVisualViewport(true);
  const { t } = useTranslation();
  const { screen, identity, code, setCode, submit, working, refused } = useKioskSetup({ onClose: onClose });
  const headingRef = useRef(null);

  useEffect(() => {
    if (headingRef.current) headingRef.current.focus();
  }, [screen]);

  const sz = getSizes();
  const pickupLine = getKioskPickupLine(getCurrentKioskConfig());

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
    actions = <ActionButton primary onClick={onClose}>{t('walkUp.readyDone')}</ActionButton>;
  } else {
    body = (
      <Box w="100%" onKeyDown={(e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submit(); } }}>
        <FormLabel htmlFor="kiosk-code" fontSize={sz.label}>{t('walkUp.codeLabel')}</FormLabel>
        <Input
          id="kiosk-code"
          value={formatCode(code)}
          onChange={(e) => setCode(e.target.value)}
          isDisabled={working || refused}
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
              {t('walkUp.codeRefused')}
            </Text>
          )}
        </Box>
      </Box>
    );
    actions = <ActionButton primary onClick={submit} isDisabled={working || refused}>{t('walkUp.codeOk')}</ActionButton>;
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
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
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
