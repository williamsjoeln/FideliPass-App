import React, { useState, useEffect } from 'react';
import { INITIAL_BUSINESS } from './data/mockData';
import { MerchantDashboard } from './components/MerchantDashboard';
import { QRScannerModal } from './components/QRScannerModal';
import { PrintableCounterSign } from './components/PrintableCounterSign';
import { LoginScreen } from './components/LoginScreen';
import { sounds } from './utils/audio';
import {
  matchesStore,
  subscribeToStoreCustomers,
  syncCustomerToFirestore,
  updateCustomerStampsInFirestore,
  subscribeToStores,
  subscribeToAccounts,
  syncStoreToFirestore,
  syncAccountToFirestore,
  deleteCustomerFromFirestore,
  subscribeToPlatformSettings,
  subscribeToStoreNotifications,
  syncNotificationToFirestore,
  clearStoreNotificationsInFirestore
} from './services/firestoreSync';
import { db, collection, getDocs } from './services/firebase';
import { sendAppleWalletPushNotification } from './services/appleWalletService';

/**
 * Clean native iOS Merchant Terminal App entry point.
 * Contains exclusively merchant loyalty terminal functionality (no web marketing/admin/billing modules).
 */
export default function NativeMerchantApp() {
  const [platformName, setPlatformName] = useState(() => {
    try {
      return localStorage.getItem('fidelipass_platform_name') || 'FideliPass';
    } catch {
      return 'FideliPass';
    }
  });

  const [platformLogo, setPlatformLogo] = useState(() => {
    try {
      const stored = localStorage.getItem('fidelipass_platform_logo');
      if (stored && stored.startsWith('data:image')) {
        return '/logos/fidelipass-logo.png';
      }
      return stored || '/logos/fidelipass-logo.png';
    } catch {
      return '/logos/fidelipass-logo.png';
    }
  });

  const [accounts, setAccounts] = useState(() => {
    try {
      const saved = localStorage.getItem('fidelipass_accounts');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem('fidelipass_session') || sessionStorage.getItem('fidelipass_session');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && (parsed.role === 'merchant' || parsed.role === 'admin')) {
          return parsed;
        }
      }
    } catch {}
    return null;
  });

  const [appLang, setAppLang] = useState(() => {
    try {
      const saved = localStorage.getItem('fidelipass_lang');
      if (saved === 'en' || saved === 'es') return saved;
    } catch {}
    return 'es';
  });

  const toggleAppLang = (newLang) => {
    setAppLang(newLang);
    try { localStorage.setItem('fidelipass_lang', newLang); } catch {}
  };

  const [stores, setStores] = useState(() => {
    try {
      const saved = localStorage.getItem('fidelipass_stores');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [INITIAL_BUSINESS];
  });

  const [business, setBusiness] = useState(() => {
    try {
      const activeId = localStorage.getItem('fidelipass_active_store_id') || sessionStorage.getItem('fidelipass_active_store_id');
      if (activeId) {
        const specific = localStorage.getItem(`fidelipass_store_${activeId}`);
        if (specific) return JSON.parse(specific);
      }
    } catch {}
    return INITIAL_BUSINESS;
  });

  const [customers, setCustomers] = useState(() => {
    try {
      const saved = localStorage.getItem('fidelipass_customers');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [activeCustomerId, setActiveCustomerId] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [counterSignOpen, setCounterSignOpen] = useState(false);

  // Real-time Cloud Sync for accounts, stores & branding
  useEffect(() => {
    const unsubAcc = subscribeToAccounts((remoteAccounts) => {
      if (!Array.isArray(remoteAccounts) || remoteAccounts.length === 0) return;
      setAccounts(remoteAccounts);
      try {
        localStorage.setItem('fidelipass_accounts', JSON.stringify(remoteAccounts));
      } catch {}
    });

    const unsubSt = subscribeToStores((remoteStores) => {
      if (!Array.isArray(remoteStores) || remoteStores.length === 0) return;
      setStores(remoteStores);
      try {
        localStorage.setItem('fidelipass_stores', JSON.stringify(remoteStores));
      } catch {}
      setBusiness(prev => {
        const activeId = localStorage.getItem('fidelipass_active_store_id') || sessionStorage.getItem('fidelipass_active_store_id') || prev?.id;
        return remoteStores.find(s => s.id === activeId) || remoteStores[0] || prev;
      });
    });

    const unsubSettings = subscribeToPlatformSettings((settings) => {
      if (!settings) return;
      if (settings.name) {
        setPlatformName(settings.name);
        try { localStorage.setItem('fidelipass_platform_name', settings.name); } catch {}
      }
      if (settings.logo !== undefined) {
        const effectiveLogo = (settings.logo && settings.logo.startsWith('data:image'))
          ? '/logos/fidelipass-logo.png'
          : (settings.logo || '/logos/fidelipass-logo.png');
        setPlatformLogo(effectiveLogo);
      }
    });

    return () => {
      if (typeof unsubAcc === 'function') unsubAcc();
      if (typeof unsubSt === 'function') unsubSt();
      if (typeof unsubSettings === 'function') unsubSettings();
    };
  }, []);

  // Real-time Cloud Sync for store customers
  useEffect(() => {
    if (!business?.id) return;
    const unsub = subscribeToStoreCustomers(business.id, (remoteCustomers) => {
      if (!Array.isArray(remoteCustomers)) return;
      setCustomers(remoteCustomers);
      try {
        localStorage.setItem('fidelipass_customers', JSON.stringify(remoteCustomers));
      } catch {}
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, [business?.id]);

  // Real-time Cloud Sync for store notifications
  useEffect(() => {
    if (!business?.id) return;
    const unsubNotif = subscribeToStoreNotifications(
      business.id,
      () => {},
      (allNotifs) => {
        if (Array.isArray(allNotifs)) {
          setNotifications(allNotifs);
        }
      }
    );
    return () => {
      if (typeof unsubNotif === 'function') unsubNotif();
    };
  }, [business?.id]);

  // Fallback direct Firestore lookup if user submits login before snapshot settles
  const handleFallbackAccountLookup = async (email) => {
    try {
      const snap = await getDocs(collection(db, 'accounts'));
      const fetched = [];
      snap.forEach(d => fetched.push({ id: d.id, ...d.data() }));
      if (fetched.length > 0) {
        setAccounts(fetched);
        try { localStorage.setItem('fidelipass_accounts', JSON.stringify(fetched)); } catch {}
        const trimmed = String(email || '').trim().toLowerCase();
        return fetched.find(a => a.email && a.email.toLowerCase().trim() === trimmed) || null;
      }
    } catch (e) {
      console.warn('Account lookup note:', e?.message);
    }
    return null;
  };

  const handleLogin = async (account, rememberMe = true) => {
    try {
      const savedLang = localStorage.getItem('fidelipass_lang');
      if (savedLang === 'en' || savedLang === 'es') {
        setAppLang(savedLang);
      }
    } catch {}

    setCurrentUser(account);
    try {
      localStorage.setItem('fidelipass_remember_me', String(rememberMe));
      if (rememberMe) {
        localStorage.setItem('fidelipass_session', JSON.stringify(account));
      } else {
        localStorage.removeItem('fidelipass_session');
      }
      sessionStorage.setItem('fidelipass_session', JSON.stringify(account));
    } catch {}

    let storeList = stores;
    if (!storeList || storeList.length === 0 || (storeList.length === 1 && storeList[0].id === INITIAL_BUSINESS.id && account.businessId && account.businessId !== INITIAL_BUSINESS.id)) {
      try {
        const snap = await getDocs(collection(db, 'stores'));
        const fetched = [];
        snap.forEach(d => fetched.push({ id: d.id, ...d.data() }));
        if (fetched.length > 0) {
          storeList = fetched;
          setStores(fetched);
        }
      } catch {}
    }

    const matchedStore =
      storeList.find(s => account.businessId && s.id === account.businessId) ||
      storeList.find(s => s.ownerEmail && account.email && s.ownerEmail.toLowerCase().trim() === account.email.toLowerCase().trim()) ||
      storeList[0] ||
      INITIAL_BUSINESS;

    setBusiness(matchedStore);
    try {
      localStorage.setItem('fidelipass_active_store_id', matchedStore.id);
      sessionStorage.setItem('fidelipass_active_store_id', matchedStore.id);
    } catch {}
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setActiveCustomerId(null);
    try {
      localStorage.removeItem('fidelipass_session');
      localStorage.removeItem('fidelipass_active_store_id');
      sessionStorage.removeItem('fidelipass_session');
      sessionStorage.removeItem('fidelipass_active_store_id');
    } catch {}
  };

  const handleAddStamp = (customerOrId) => {
    const targetId = String(typeof customerOrId === 'object' ? (customerOrId.id || '') : (customerOrId || '')).toLowerCase().trim();
    if (!targetId) return;

    const initialObj = typeof customerOrId === 'object' ? customerOrId : null;
    const now = Date.now();
    setActiveCustomerId(targetId);

    setCustomers(prev => {
      let updatedCustomer = null;
      let foundInPrev = false;

      const updatedList = prev.map(c => {
        if (c.id && c.id.toLowerCase().trim() === targetId) {
          foundInPrev = true;
          const nextStamps = Math.min(business.maxStamps || 8, (c.currentStamps || 0) + 1);
          const newHistory = [
            {
              id: 'h-' + now,
              type: 'stamp',
              date: 'Hoy, ahora',
              createdAt: now,
              amount: 4.50,
              note: `Sello #${nextStamps} otorgado`
            },
            ...(c.history || [])
          ];
          const updated = {
            ...c,
            currentStamps: nextStamps,
            lastVisit: 'Hoy, recién',
            lastActivityAt: now,
            totalSpent: (c.totalSpent || 0) + 4.50,
            history: newHistory
          };
          updatedCustomer = updated;

          syncCustomerToFirestore(updated);
          updateCustomerStampsInFirestore(c.id, nextStamps, newHistory);
          try {
            localStorage.setItem(`fidelipass_cust_${c.id}`, JSON.stringify(updated));
          } catch {}

          sendAppleWalletPushNotification({
            storeId: business.id,
            customerId: c.id,
            serialNumber: `${business.id}_${c.id}`,
            phone: c.phone,
            message: `¡Ganaste 1 nuevo sello en ${business.name}! Tienes ${nextStamps} de ${business.maxStamps || 8} sellos.`
          }).catch(() => {});

          return updated;
        }
        return c;
      });

      if (!foundInPrev) {
        const baseCust = initialObj || {
          id: targetId,
          businessId: business.id,
          name: `Cliente (${targetId.replace(/\D/g, '') || 'VIP'})`,
          phone: '',
          email: `${targetId}@fidelipass.com`,
          status: 'Activo',
          device: 'Celular (App Digital)',
          deviceType: 'mobile',
          currentStamps: 0,
          totalSpent: 0,
          rewardsClaimed: 0,
          joinedDate: 'Hoy',
          history: []
        };

        const nextStamps = Math.min(business.maxStamps || 8, (baseCust.currentStamps || 0) + 1);
        const newHistory = [
          {
            id: 'h-' + now,
            type: 'stamp',
            date: 'Hoy, ahora',
            createdAt: now,
            amount: 4.50,
            note: `Sello #${nextStamps} otorgado`
          },
          ...(baseCust.history || [])
        ];

        updatedCustomer = {
          ...baseCust,
          currentStamps: nextStamps,
          lastVisit: 'Hoy, recién',
          lastActivityAt: now,
          totalSpent: (baseCust.totalSpent || 0) + 4.50,
          history: newHistory
        };

        syncCustomerToFirestore(updatedCustomer);
        updateCustomerStampsInFirestore(targetId, nextStamps, newHistory);

        sendAppleWalletPushNotification({
          storeId: business.id,
          customerId: targetId,
          serialNumber: `${business.id}_${targetId}`,
          phone: updatedCustomer.phone,
          message: `¡Ganaste 1 nuevo sello en ${business.name}! Tienes ${nextStamps} de ${business.maxStamps || 8} sellos.`
        }).catch(() => {});

        return [updatedCustomer, ...prev];
      }

      if (updatedCustomer) {
        const remaining = updatedList.filter(c => c.id !== updatedCustomer.id);
        return [updatedCustomer, ...remaining];
      }
      return updatedList;
    });
  };

  const handleUndoStamp = (customerId) => {
    setCustomers(prev => prev.map(c => {
      if (c.id.toLowerCase() === String(customerId).toLowerCase()) {
        if (c.currentStamps <= 1) return c;
        const nextStamps = Math.max(1, c.currentStamps - 1);
        const newHistory = [
          {
            id: 'h-' + Date.now(),
            type: 'undo',
            date: 'Hoy, ahora',
            note: `↺ Se deshizo el último sello (queda en ${nextStamps})`
          },
          ...(c.history || [])
        ];
        const updated = {
          ...c,
          currentStamps: nextStamps,
          history: newHistory
        };
        syncCustomerToFirestore(updated);
        updateCustomerStampsInFirestore(c.id, nextStamps, newHistory);
        sendAppleWalletPushNotification({
          storeId: business.id,
          customerId: c.id,
          serialNumber: `${business.id}_${c.id}`,
          phone: c.phone,
          message: `Tus sellos en ${business.name} se actualizaron a ${nextStamps} de ${business.maxStamps || 8}.`
        }).catch(() => {});
        return updated;
      }
      return c;
    }));
  };

  const handleClaimReward = (customerId) => {
    const now = Date.now();
    setCustomers(prev => prev.map(c => {
      if (c.id.toLowerCase() === String(customerId).toLowerCase()) {
        const newHistory = [
          {
            id: 'h-' + now,
            type: 'claimed',
            date: 'Hoy, ahora',
            createdAt: now,
            note: `🎉 ¡Premio canjeado!: ${business.rewardTitle}`
          },
          ...(c.history || [])
        ];
        const updated = {
          ...c,
          currentStamps: 0,
          rewardsClaimed: (c.rewardsClaimed || 0) + 1,
          lastActivityAt: now,
          history: newHistory
        };
        syncCustomerToFirestore(updated);
        updateCustomerStampsInFirestore(c.id, 0, newHistory);
        sendAppleWalletPushNotification({
          storeId: business.id,
          customerId: c.id,
          serialNumber: `${business.id}_${c.id}`,
          phone: c.phone,
          message: `¡Premio canjeado en ${business.name}! Tu tarjeta ha iniciado un nuevo ciclo.`
        }).catch(() => {});
        return updated;
      }
      return c;
    }));
  };

  const handleSendPush = async (notif) => {
    const now = Date.now();
    const timeFormatted = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const storeNotif = {
      ...notif,
      businessId: business.id,
      businessName: business.name,
      sentAt: notif.sentAt || `Hoy, ${timeFormatted}`,
      time: notif.time || `Hoy, ${timeFormatted}`,
      createdAt: notif.createdAt || now,
      recipientsCount: notif.recipientsCount || customers.length || 1,
      openedCount: 0
    };

    setNotifications(prev => [storeNotif, ...prev.filter(n => n.id !== storeNotif.id)]);
    sounds.playPush();
    await syncNotificationToFirestore(storeNotif);

    try {
      await sendAppleWalletPushNotification({
        storeId: business.id,
        customerId: storeNotif.targetCustomerId,
        serialNumber: storeNotif.targetCustomerId
          ? `${business.id}_${storeNotif.targetCustomerId}`
          : (storeNotif.targetCustomerPhone ? `${business.id}_${storeNotif.targetCustomerPhone.replace(/\D/g, '')}` : null),
        phone: storeNotif.targetCustomerPhone,
        message: storeNotif.message
      });
    } catch (err) {
      console.warn('Apple Wallet push dispatch note:', err);
    }
  };

  const handleClearNotifications = async () => {
    if (!business?.id) return;
    setNotifications([]);
    await clearStoreNotificationsInFirestore(business.id);
  };

  const handleUpdateStore = async (updatedStore) => {
    setBusiness(prev => (prev && prev.id === updatedStore.id ? { ...prev, ...updatedStore } : prev));
    setStores(prev => prev.map(s => s.id === updatedStore.id ? { ...s, ...updatedStore } : s));
    syncStoreToFirestore(updatedStore);
    try {
      await sendAppleWalletPushNotification({
        storeId: updatedStore.id,
        serialNumber: 'ALL',
        message: `✨ ${updatedStore.name}: ¡Tarjeta de fidelidad actualizada!`
      });
    } catch {}
  };

  const handleChangePassword = (businessId, newPassword) => {
    const trimmedPass = String(newPassword).trim();
    setStores(prev => prev.map(s => {
      if (s.id === businessId) {
        const u = { ...s, ownerPassword: trimmedPass };
        syncStoreToFirestore(u);
        return u;
      }
      return s;
    }));
    if (business.id === businessId) {
      setBusiness(prev => {
        const u = { ...prev, ownerPassword: trimmedPass };
        syncStoreToFirestore(u);
        return u;
      });
    }
    setAccounts(prev => prev.map(a => {
      if (a.businessId === businessId) {
        const u = { ...a, password: trimmedPass };
        syncAccountToFirestore(u);
        return u;
      }
      return a;
    }));
  };

  const handleUpdateCustomer = (updatedCust) => {
    setCustomers(prev => prev.map(c => {
      if (c.id.toLowerCase() === updatedCust.id.toLowerCase()) {
        const merged = { ...c, ...updatedCust };
        syncCustomerToFirestore(merged);
        return merged;
      }
      return c;
    }));
  };

  const handleDeleteCustomer = async (customerId) => {
    if (!customerId) return;
    setCustomers(prev => prev.filter(c => c.id !== customerId));
    if (activeCustomerId === customerId) setActiveCustomerId(null);
    await deleteCustomerFromFirestore(customerId);
  };

  const handleAddNewCustomerFromScan = (scannedCust) => {
    setCustomers(prev => {
      const exists = prev.find(c => c.id.toLowerCase() === scannedCust.id.toLowerCase());
      if (exists) return prev;
      return [scannedCust, ...prev];
    });
    setActiveCustomerId(scannedCust.id);
    syncCustomerToFirestore(scannedCust);
  };

  if (!currentUser) {
    return (
      <LoginScreen
        platformName={platformName}
        platformLogo={platformLogo}
        accounts={accounts}
        onLogin={handleLogin}
        onLookupAccount={handleFallbackAccountLookup}
        onBackToLanding={null}
        currentLang={appLang}
        onToggleLang={toggleAppLang}
      />
    );
  }

  const effectiveStoreCustomers = customers.filter(c =>
    matchesStore(c.businessId, business.id) || (business.slug && matchesStore(c.businessId, business.slug))
  );

  const currentStoreNotifications = notifications.filter(n =>
    n.businessId === business.id || (!n.businessId && business.id === 'mc-rolls')
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col font-sans selection:bg-sky-100 selection:text-sky-900 overflow-x-hidden">
      <main className="flex-1 w-full">
        <div className="flex flex-col items-center w-full h-full">
          <MerchantDashboard
            currentUser={currentUser}
            business={business}
            customers={effectiveStoreCustomers}
            platformName={platformName}
            platformLogo={platformLogo}
            selectedCustomerId={activeCustomerId}
            onSelectCustomer={setActiveCustomerId}
            onAddStamp={handleAddStamp}
            onUndoStamp={handleUndoStamp}
            onClaimReward={handleClaimReward}
            onOpenScanner={() => setScannerOpen(true)}
            onSendPushNotification={handleSendPush}
            onClearNotifications={handleClearNotifications}
            notifications={currentStoreNotifications}
            onOpenCounterSign={() => setCounterSignOpen(true)}
            onUpdateBusiness={handleUpdateStore}
            onChangePassword={(newPass) => handleChangePassword(business.id, newPass)}
            onUpdateCustomer={handleUpdateCustomer}
            onDeleteCustomer={handleDeleteCustomer}
            onLogout={handleLogout}
            appLang={appLang}
            setAppLang={toggleAppLang}
          />
        </div>
      </main>

      <QRScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        business={business}
        customers={effectiveStoreCustomers}
        onAddNewCustomerFromScan={handleAddNewCustomerFromScan}
        onScanSuccess={(cust) => {
          handleAddStamp(cust);
        }}
      />

      {counterSignOpen && (
        <PrintableCounterSign
          business={business}
          onClose={() => setCounterSignOpen(false)}
        />
      )}
    </div>
  );
}
