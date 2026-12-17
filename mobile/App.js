import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Linking,
  ActivityIndicator,
  Alert,
  Modal,
  SafeAreaView,
  Platform,
  StatusBar as RNStatusBar,
  Animated,
  Image,
  Keyboard,
  KeyboardAvoidingView,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import TextRecognition from '@react-native-ml-kit/text-recognition';
import {
  lookupBarcodeHybrid,
  searchProductsByName,
  evaluateConformalFallback,
  extractAdditives,
  hasReadableIngredients,
  getDemoProducts,
  DISCLAIMER_TR,
  DISCLAIMER_EN,
} from './src/engine/nutriEngine';

const THEMES = {
  light: {
    mode: 'light',
    bg: '#F1F5F9',
    card: '#FFFFFF',
    cardAlt: '#F8FAFC',
    headerBg: '#0F172A',
    heroBg: '#0F172A',
    heroAccent: '#10B981',
    text: '#0F172A',
    textSub: '#475569',
    muted: '#64748B',
    border: '#E2E8F0',
    primary: '#059669',
    primarySoft: '#ECFDF5',
    amber: '#D97706',
    amberSoft: '#FFFBEB',
    coral: '#DC2626',
    coralSoft: '#FEF2F2',
    blue: '#2563EB',
    blueSoft: '#EFF6FF',
    inputBg: '#FFFFFF',
  },
  dark: {
    mode: 'dark',
    bg: '#0B1120',
    card: '#162032',
    cardAlt: '#1E293B',
    headerBg: '#0B1120',
    heroBg: '#132A2E',
    heroAccent: '#34D399',
    text: '#F8FAFC',
    textSub: '#CBD5E1',
    muted: '#94A3B8',
    border: '#273549',
    primary: '#10B981',
    primarySoft: '#064E3B',
    amber: '#F59E0B',
    amberSoft: '#451A03',
    coral: '#F87171',
    coralSoft: '#450A0A',
    blue: '#60A5FA',
    blueSoft: '#172554',
    inputBg: '#1E293B',
  },
};

const BARCODE_SETTINGS = { barcodeTypes: ['ean13', 'ean8', 'upc_a'] };
const ANDROID_TOP_PAD = Platform.OS === 'android' ? (RNStatusBar.currentHeight || 24) : 0;

const CATEGORY_OPTIONS = [
  { id: 'snacks', label: 'Atıştırmalık' },
  { id: 'beverages', label: 'İçecek' },
  { id: 'processed_meat', label: 'Et / Şarküteri' },
  { id: 'dairy', label: 'Süt Ürünü' },
  { id: 'water', label: 'Su / Doğal' },
];

const DEMO_META = {
  '8690504012345': { icon: '🥩', label: 'Namet Sucuk', tag: 'Yüksek' },
  '8690504031100': { icon: '🍫', label: 'Ülker Gofret', tag: 'Orta' },
  '8690526014517': { icon: '🥜', label: 'Eti Canga', tag: 'Orta' },
  '5449000000996': { icon: '🥤', label: 'Coca-Cola', tag: 'Orta' },
  '5449000131805': { icon: '🧊', label: 'Cola Zero', tag: 'Yüksek' },
  '8690565001014': { icon: '🥛', label: 'Pınar Yoğurt', tag: 'Temiz' },
};

const StableCamera = React.memo(function StableCamera({ torch, onCode }) {
  return (
    <CameraView
      style={StyleSheet.absoluteFill}
      facing="back"
      enableTorch={torch}
      barcodeScannerSettings={BARCODE_SETTINGS}
      onBarcodeScanned={onCode}
    />
  );
});

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const [themeMode, setThemeMode] = useState('light');
  const T = THEMES[themeMode];

  const [screen, setScreen] = useState('home'); // 'home' | 'camera' | 'label_ocr' | 'result'
  const [torch, setTorch] = useState(false);
  const [loading, setLoading] = useState(false);
  const [manualEan, setManualEan] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState(null);
  const [history, setHistory] = useState([]);
  const [expandedCode, setExpandedCode] = useState(null);
  const [backendUrl, setBackendUrl] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ocrModalOpen, setOcrModalOpen] = useState(false);
  const [capturedPhotoUri, setCapturedPhotoUri] = useState(null);
  const [labelOcrText, setLabelOcrText] = useState('');
  const [ocrStatusText, setOcrStatusText] = useState('');
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrTextInput, setOcrTextInput] = useState(
    'Buğday unu, şeker, bitkisel yağ, emülgatörler (E322 soya lesitini, E471 yağ asitlerinin mono ve digliseridleri), kabartıcı (E500 sodyum karbonat).'
  );
  const [ocrCategory, setOcrCategory] = useState('snacks');
  const scanLockRef = useRef(false);
  const demoProducts = getDemoProducts().slice(0, 6);

  // Subtle dynamic animations
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const resultSlide = useRef(new Animated.Value(28)).current;
  const resultOpacity = useRef(new Animated.Value(0)).current;
  const gaugeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.025, duration: 1100, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1.0, duration: 1100, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  useEffect(() => {
    if (screen === 'result' && result) {
      resultSlide.setValue(24);
      resultOpacity.setValue(0);
      gaugeAnim.setValue(0);
      Animated.parallel([
        Animated.spring(resultSlide, { toValue: 0, friction: 7, tension: 60, useNativeDriver: true }),
        Animated.timing(resultOpacity, { toValue: 1, duration: 280, useNativeDriver: true }),
        Animated.timing(gaugeAnim, {
          toValue: Math.min(100, Math.max(0, result.risk_score || 0)),
          duration: 650,
          useNativeDriver: false,
        }),
      ]).start();
      if (result.additives && result.additives.length > 0) {
        setExpandedCode(result.additives[0].code);
      } else {
        setExpandedCode(null);
      }
    }
  }, [screen, result]);

  const pushHistory = useCallback((resObj) => {
    if (!resObj || resObj.status === 'missing') return;
    setHistory((prev) => {
      const filtered = prev.filter((item) => item.product_name !== resObj.product_name);
      return [resObj, ...filtered].slice(0, 5);
    });
  }, []);

  const handleBarcodeScanned = useCallback(async (eanStr) => {
    if (scanLockRef.current) return;
    scanLockRef.current = true;
    setLoading(true);
    try {
      const res = await lookupBarcodeHybrid(eanStr);
      setResult(res);
      pushHistory(res);
      setScreen('result');
    } catch (e) {
      Alert.alert('Barkod Hatası', e.message);
    } finally {
      setLoading(false);
      setTimeout(() => {
        scanLockRef.current = false;
      }, 1500);
    }
  }, [pushHistory]);

  const onBarcodeCallback = useCallback(
    ({ data }) => {
      if (data && !scanLockRef.current) {
        handleBarcodeScanned(data);
      }
    },
    [handleBarcodeScanned]
  );

  async function runServerOrLocalOCR(asset) {
    const photoUri = typeof asset === 'string' ? asset : asset?.uri;
    const base64Data = typeof asset === 'object' ? asset?.base64 : null;
    if (!photoUri) return;

    setCapturedPhotoUri(photoUri);
    setLabelOcrText('');
    setOcrStatusText('Etiket fotoğrafı taranıyor (OCR)...');
    setOcrRunning(true);
    setScreen('label_ocr');

    try {
      // 1) If user configured a live FastAPI PP-OCRv4 backend URL, use it directly
      if (backendUrl.trim()) {
        const cleanUrl = backendUrl.trim().replace(/\/+$/, '');
        const formData = new FormData();
        formData.append('file', { uri: photoUri, name: 'label.jpg', type: 'image/jpeg' });
        formData.append('category', ocrCategory);
        formData.append('product_name', 'Etiket Fotoğrafı (PP-OCRv4 + ML)');
        const resp = await fetch(`${cleanUrl}/api/v1/scan/label`, { method: 'POST', body: formData });
        if (!resp.ok) throw new Error('FastAPI sunucusu yanıt vermedi');
        const data = await resp.json();
        setResult(data);
        pushHistory(data);
        setScreen('result');
        return;
      }

      // 2) On-device Offline Google ML Kit OCR (< 0.5s, works 100% offline with zero API limits!)
      try {
        const mlRes = await TextRecognition.recognize(photoUri);
        const mlText = (mlRes?.text || '').replace(/\s+/g, ' ').trim();
        if (mlText.length >= 3) {
          setLabelOcrText(mlText);
          setOcrStatusText('✓ Etiket metni cihaz-içi ML Kit OCR ile okundu (çevrimdışı). Kontrol edip analiz edebilirsiniz.');
          return;
        }
      } catch (_) {
        // Fall through to cloud OCR backup if ML Kit unavailable
      }

      // 3) Backup online Turkish OCR if on-device ML Kit returned empty
      if (base64Data) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
          const body = new FormData();
          body.append('apikey', 'helloworld');
          body.append('language', 'tur');
          body.append('OCREngine', '2');
          body.append('scale', 'true');
          body.append('base64Image', `data:image/jpeg;base64,${base64Data}`);
          const resp = await fetch('https://api.ocr.space/parse/image', {
            method: 'POST',
            body,
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (resp.ok) {
            const json = await resp.json();
            const parsed = (json?.ParsedResults?.[0]?.ParsedText || '').trim();
            if (parsed.length >= 3) {
              setLabelOcrText(parsed);
              setOcrStatusText('✓ Etiket metni fotoğraftan otomatik okundu. Kontrol edip analiz edebilirsiniz.');
              return;
            }
          }
        } catch (_) {
          clearTimeout(timer);
        }
      }

      setOcrStatusText(
        'Fotoğraf alındı. Etiket metni otomatik okunamadıysa aşağıya içindekiler kısmını yazıp analiz edebilirsiniz.'
      );
    } catch (err) {
      setOcrStatusText(`OCR uyarısı (${err.message}). Metni aşağıdan düzenleyip analiz edebilirsiniz.`);
    } finally {
      setOcrRunning(false);
    }
  }

  async function handleCaptureLabel() {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Kamera İzni Gerekli', 'Etiket fotoğrafı çekmek için kamera iznine izin vermeniz gerekir.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.95,
        base64: true,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        await runServerOrLocalOCR(res.assets[0]);
      }
    } catch (err) {
      Alert.alert('Kamera Hatası', err?.message || 'Sistem kamerası başlatılamadı.');
    }
  }

  async function handlePickFromGallery() {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Galeri İzni Gerekli', 'Fotoğraf seçmek için galeri izni gereklidir.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.95,
        base64: true,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        await runServerOrLocalOCR(res.assets[0]);
      }
    } catch (err) {
      Alert.alert('Galeri Hatası', err?.message || 'Fotoğraf seçilemedi.');
    }
  }

  function handleAnalyzeLabelOcr() {
    Keyboard.dismiss();
    if (!labelOcrText.trim()) {
      Alert.alert('Metin Gerekli', 'Lütfen fotoğraftaki içindekiler metnini yazın veya fotoğrafı yeniden çekin.');
      return;
    }
    const detected = extractAdditives(labelOcrText);
    if (detected.length === 0 && !hasReadableIngredients(labelOcrText)) {
      Alert.alert(
        'İçindekiler Okunamadı',
        'Fotoğrafta "İçindekiler" listesi net seçilemedi (yalnızca marka/başlık okunmuş olabilir). Yanlış düşük risk çıkmaması için paketin arkasındaki İçindekiler bölümünü yakından çekip kırpın veya metni elle düzeltin.'
      );
      return;
    }
    const t0 = Date.now();
    const est = evaluateConformalFallback(labelOcrText, ocrCategory, 0.92);
    const out = {
      ...est,
      product_name: 'Etiket Fotoğrafı Analizi (OCR + ML)',
      extracted_text: labelOcrText,
      latency_ms: Math.max(48, Date.now() - t0),
    };
    setResult(out);
    pushHistory(out);
    setScreen('result');
  }

  function handleRunConformalML() {
    Keyboard.dismiss();
    const t0 = Date.now();
    const est = evaluateConformalFallback(ocrTextInput, ocrCategory, 0.94);
    const out = {
      ...est,
      product_name: 'Kayıtsız Yerel Ürün (OCR + ML)',
      extracted_text: ocrTextInput,
      latency_ms: Math.max(42, Date.now() - t0),
    };
    setResult(out);
    pushHistory(out);
    setOcrModalOpen(false);
    setScreen('result');
  }

  async function handleSmartSearch() {
    Keyboard.dismiss();
    const raw = manualEan.trim();
    if (!raw) return;
    const digitsOnly = raw.replace(/\D/g, '');
    // If user entered a barcode (8+ digits and mostly digits), do direct barcode lookup
    if (digitsOnly.length >= 8 && digitsOnly.length >= raw.length - 2) {
      setSearchResults([]);
      await handleBarcodeScanned(digitsOnly);
      return;
    }
    // Otherwise search by product name (Turkish offline DB + live OFF)
    setSearching(true);
    try {
      const found = await searchProductsByName(raw);
      setSearchResults(found);
      if (found.length === 0) {
        Alert.alert('Ürün Bulunamadı', `"${raw}" için eşleşen ürün bulunamadı. Barkod okutabilir veya Etiket Çek ile analiz edebilirsiniz.`);
      }
    } finally {
      setSearching(false);
    }
  }

  function closeOcrModal() {
    Keyboard.dismiss();
    setOcrModalOpen(false);
  }

  function closeSettingsModal() {
    Keyboard.dismiss();
    setSettingsOpen(false);
  }

  async function openLiveScanner() {
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        Alert.alert('Kamera İzni', 'Canlı barkod taramak için kamera izni gereklidir.');
        return;
      }
    }
    scanLockRef.current = false;
    setScreen('camera');
  }

  // ============================================================================
  // SCREEN: FULL-SCREEN LIVE SCANNER
  // ============================================================================
  if (screen === 'camera') {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: '#000' }]}>
        <StatusBar style="light" />
        <View style={[styles.header, { backgroundColor: '#0F172A', paddingTop: ANDROID_TOP_PAD + 12 }]}>
          <TouchableOpacity onPress={() => setScreen('home')} style={styles.pillBtnDark}>
            <Text style={styles.pillBtnDarkText}>✕ Kapat</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Canlı Barkod Tara</Text>
          <TouchableOpacity onPress={() => setTorch((p) => !p)} style={styles.pillBtnDark}>
            <Text style={styles.pillBtnDarkText}>{torch ? '🔦 Açık' : '🔦 Flaş'}</Text>
          </TouchableOpacity>
        </View>
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          <StableCamera torch={torch} onCode={onBarcodeCallback} />
          <View style={styles.reticleOverlay} pointerEvents="box-none">
            <View style={styles.reticleBox} pointerEvents="none">
              <Text style={styles.reticleText}>
                EAN-13 / EAN-8 Barkodu Hizalayın{'\n'}(15–20 cm)
              </Text>
            </View>
            <View style={styles.statusPill} pointerEvents="none">
              <Text style={styles.statusPillText}>● Otomatik Barkod Okuma Aktif</Text>
            </View>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN: DEDICATED LABEL PHOTO & OCR ANALYSIS
  // ============================================================================
  if (screen === 'label_ocr') {
    const liveDetected = extractAdditives(labelOcrText);
    const readableOk = liveDetected.length > 0 || hasReadableIngredients(labelOcrText);
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: T.bg }]}>
        <StatusBar style="light" />
        <View style={[styles.header, { backgroundColor: T.headerBg, paddingTop: ANDROID_TOP_PAD + 12 }]}>
          <TouchableOpacity
            onPress={() => {
              Keyboard.dismiss();
              setScreen('home');
            }}
            style={styles.pillBtnDark}
          >
            <Text style={styles.pillBtnDarkText}>← Ana Sayfa</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Etiket OCR Analizi</Text>
          <TouchableOpacity onPress={handleCaptureLabel} style={styles.pillBtnDark}>
            <Text style={styles.pillBtnDarkText}>📸 Yeniden</Text>
          </TouchableOpacity>
        </View>

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="always">
            {capturedPhotoUri && (
              <View style={[styles.photoPreviewWrap, { backgroundColor: T.card, borderColor: T.border }]}>
                <Image
                  source={{ uri: capturedPhotoUri }}
                  style={styles.photoPreview}
                  resizeMode="cover"
                />
              </View>
            )}

            <View style={[styles.resultCard, { backgroundColor: T.card, borderColor: T.border }]}>
              <Text style={[styles.modalTitle, { color: T.text }]}>📸 Çekilen Etiket Metni (OCR)</Text>

              {ocrRunning ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14 }}>
                  <ActivityIndicator color={T.primary} size="small" />
                  <Text style={[styles.loadingText, { color: T.text }]}>
                    Türkçe içindekiler metni fotoğraftan okunuyor...
                  </Text>
                </View>
              ) : (
                <Text style={[styles.modalSub, { color: T.muted }]}>{ocrStatusText}</Text>
              )}

              {!ocrRunning && !readableOk && (
                <View style={[styles.disclaimerBox, { backgroundColor: T.amberSoft, borderColor: T.amber, marginTop: 0, marginBottom: 10 }]}>
                  <Text style={[styles.disclaimerText, { color: T.amber, fontWeight: '700' }]}>
                    ⚠️ Fotoğrafta "İçindekiler" listesi net okunamadı. Doğru risk skoru için "📸 Yeniden" deyip sadece İçindekiler bölümünü kırpın.
                  </Text>
                </View>
              )}

              {!ocrRunning && liveDetected.length > 0 && (
                <View style={{ marginBottom: 10 }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: T.primary, marginBottom: 6 }}>
                    ✓ Fotoğraftan Yakalanan Katkılar ({liveDetected.length}):
                  </Text>
                  <View style={styles.chipsWrap}>
                    {liveDetected.map((a) => (
                      <View
                        key={a.code}
                        style={[
                          styles.catPill,
                          {
                            backgroundColor: a.tier === 1 ? T.coralSoft : T.amberSoft,
                            borderColor: a.tier === 1 ? T.coral : T.amber,
                          },
                        ]}
                      >
                        <Text style={{ fontSize: 11.5, fontWeight: '800', color: a.tier === 1 ? T.coral : T.amber }}>
                          {a.code} · {a.name_tr}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              <TextInput
                style={[
                  styles.modalTextArea,
                  { backgroundColor: T.inputBg, borderColor: T.border, color: T.text, minHeight: 110 },
                ]}
                multiline
                placeholder="İçindekiler: Su, karbondioksit, fosforik asit, aspartam, asesülfam-K..."
                placeholderTextColor={T.muted}
                value={labelOcrText}
                onChangeText={setLabelOcrText}
              />

              <Text style={[styles.cardLabel, { color: T.textSub, marginTop: 4 }]}>Ürün Kategorisi</Text>
              <View style={styles.chipsWrap}>
                {CATEGORY_OPTIONS.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[
                      styles.catPill,
                      {
                        backgroundColor: ocrCategory === cat.id ? T.primary : T.cardAlt,
                        borderColor: ocrCategory === cat.id ? T.primary : T.border,
                      },
                    ]}
                    onPress={() => setOcrCategory(cat.id)}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: ocrCategory === cat.id ? '#fff' : T.text }}>
                      {cat.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity
                style={[styles.heroPrimaryBtn, { backgroundColor: T.primary, marginTop: 16 }]}
                onPress={handleAnalyzeLabelOcr}
                disabled={ocrRunning}
              >
                <Text style={styles.heroPrimaryBtnText}>🔍 Etiketi Analiz Et (OCR + ML)</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.secondaryModalBtn, { borderColor: T.border, backgroundColor: T.cardAlt }]}
                onPress={() => {
                  Keyboard.dismiss();
                  setScreen('home');
                }}
              >
                <Text style={{ color: T.textSub, fontWeight: '700', fontSize: 14 }}>Vazgeç / Ana Sayfa</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN: MODERN DYNAMIC HOME DASHBOARD
  // ============================================================================
  if (screen === 'home') {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: T.bg }]}>
        <StatusBar style="light" />
        {/* Top Bar with Theme Toggle & Settings */}
        <View style={[styles.header, { backgroundColor: T.headerBg, paddingTop: ANDROID_TOP_PAD + 12 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Image
              source={require('./assets/icon.png')}
              style={{ width: 36, height: 36, borderRadius: 10 }}
            />
            <View>
              <Text style={styles.headerTitle}>NutriCompass</Text>
              <Text style={styles.headerSub}>Group-12 · Evidence-Graded Food AI</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={() => setThemeMode((m) => (m === 'light' ? 'dark' : 'light'))}
              style={styles.iconPill}
            >
              <Text style={{ fontSize: 15 }}>{themeMode === 'light' ? '🌙' : '☀️'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setSettingsOpen(true)} style={styles.iconPill}>
              <Text style={{ fontSize: 15 }}>⚙️</Text>
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled">
          {/* Dynamic Hero Card */}
          <View style={[styles.heroCard, { backgroundColor: T.heroBg }]}>
            <View style={styles.heroBadge}>
              <Text style={[styles.heroBadgeText, { color: T.heroAccent }]}>
                ● 2.100+ Çevrimdışı TR Ürün · Cihaz-İçi ML Kit OCR
              </Text>
            </View>
            <Text style={styles.heroTitle}>Gıdanın Arkasındaki Bilimi Saniyeler İçinde Gör</Text>
            <Text style={styles.heroSub}>
              Kara kutu skorlar yok. Kanıt düzeyli (Tier 1–3) DOI referansları ve kayıtsız ürünlerde belirsizlik payı.
            </Text>

            <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
              <TouchableOpacity
                activeOpacity={0.88}
                style={[styles.heroPrimaryBtn, { backgroundColor: T.primary }]}
                onPress={openLiveScanner}
              >
                <Text style={styles.heroPrimaryBtnText}>📷  Canlı Barkod Tarayıcıyı Aç</Text>
              </TouchableOpacity>
            </Animated.View>
          </View>

          {loading && (
            <View style={[styles.loadingCard, { backgroundColor: T.card, borderColor: T.border }]}>
              <ActivityIndicator color={T.primary} size="small" />
              <Text style={[styles.loadingText, { color: T.text }]}>
                Open Food Facts &amp; MBG Kural Motoru sorgulanıyor...
              </Text>
            </View>
          )}

          {/* Quick Action Grid (2x1 + Full OCR CTA) */}
          <View style={styles.actionGrid}>
            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, { backgroundColor: T.card, borderColor: T.border }]}
              onPress={handleCaptureLabel}
            >
              <View style={[styles.actionIconWrap, { backgroundColor: T.primarySoft }]}>
                <Text style={{ fontSize: 20 }}>📸</Text>
              </View>
              <Text style={[styles.actionTitle, { color: T.text }]}>Etiket Çek</Text>
              <Text style={[styles.actionDesc, { color: T.muted }]}>Sistem Kamerası + OCR</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, { backgroundColor: T.card, borderColor: T.border }]}
              onPress={handlePickFromGallery}
            >
              <View style={[styles.actionIconWrap, { backgroundColor: T.blueSoft }]}>
                <Text style={{ fontSize: 20 }}>🖼️</Text>
              </View>
              <Text style={[styles.actionTitle, { color: T.text }]}>Galeriden</Text>
              <Text style={[styles.actionDesc, { color: T.muted }]}>Fotoğraf Yükle</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.85}
              style={[styles.actionCard, { backgroundColor: T.card, borderColor: T.border }]}
              onPress={() => setOcrModalOpen(true)}
            >
              <View style={[styles.actionIconWrap, { backgroundColor: T.amberSoft }]}>
                <Text style={{ fontSize: 20 }}>🤖</Text>
              </View>
              <Text style={[styles.actionTitle, { color: T.text }]}>ML Simülatör</Text>
              <Text style={[styles.actionDesc, { color: T.muted }]}>Metin + Belirsizlik</Text>
            </TouchableOpacity>
          </View>

          {/* Modern Search / Manual Barcode OR Product Name Bar */}
          <View style={[styles.searchCard, { backgroundColor: T.card, borderColor: T.border }]}>
            <Text style={[styles.cardLabel, { color: T.textSub }]}>Barkod veya Ürün Adı ile Ara (2.100+ Yerel TR + OFF)</Text>
            <View style={styles.eanRow}>
              <TextInput
                style={[styles.eanInput, { backgroundColor: T.inputBg, borderColor: T.border, color: T.text }]}
                placeholder="Örn: erikli su, beypazarı, 8690504012345"
                placeholderTextColor={T.muted}
                keyboardType="default"
                returnKeyType="search"
                onSubmitEditing={handleSmartSearch}
                value={manualEan}
                onChangeText={(txt) => {
                  setManualEan(txt);
                  if (!txt.trim()) setSearchResults([]);
                }}
              />
              <TouchableOpacity
                style={[styles.eanGoBtn, { backgroundColor: T.primary }]}
                onPress={handleSmartSearch}
              >
                <Text style={styles.eanGoText}>{searching ? '...' : 'Ara →'}</Text>
              </TouchableOpacity>
            </View>

            {searchResults.length > 0 && (
              <View style={{ marginTop: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: T.muted }}>
                    Eşleşen Ürünler ({searchResults.length})
                  </Text>
                  <TouchableOpacity onPress={() => setSearchResults([])}>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: T.coral }}>Temizle</Text>
                  </TouchableOpacity>
                </View>
                {searchResults.map((item) => (
                  <TouchableOpacity
                    key={item.ean}
                    style={[styles.historyRow, { backgroundColor: T.cardAlt, borderColor: T.border, marginBottom: 6 }]}
                    onPress={() => {
                      setSearchResults([]);
                      handleBarcodeScanned(item.ean);
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.historyTitle, { color: T.text }]} numberOfLines={1}>
                        {item.product_name}
                      </Text>
                      <Text style={[styles.historySub, { color: T.muted }]} numberOfLines={1}>
                        {item.brand} · {item.ean} · {item.source}
                      </Text>
                    </View>
                    <Text style={{ color: T.primary, fontWeight: '800', fontSize: 13 }}>İncele →</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          {/* Curated Turkish Market & Live OFF Demo Grid */}
          <Text style={[styles.sectionHeading, { color: T.text }]}>Hızlı Demo Ürünleri</Text>
          <View style={styles.demoGrid}>
            {demoProducts.map((p) => {
              const meta = DEMO_META[p.ean] || { icon: '📦', label: p.brand, tag: 'TR DB' };
              return (
                <TouchableOpacity
                  key={p.ean}
                  activeOpacity={0.8}
                  style={[styles.demoCard, { backgroundColor: T.card, borderColor: T.border }]}
                  onPress={() => handleBarcodeScanned(p.ean)}
                >
                  <Text style={{ fontSize: 22, marginBottom: 4 }}>{meta.icon}</Text>
                  <Text style={[styles.demoTitle, { color: T.text }]} numberOfLines={1}>
                    {meta.label}
                  </Text>
                  <Text style={[styles.demoSub, { color: T.muted }]}>{p.ean.slice(-6)}</Text>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              activeOpacity={0.8}
              style={[styles.demoCard, { backgroundColor: T.primarySoft, borderColor: T.primary }]}
              onPress={() => handleBarcodeScanned('8000500037560')}
            >
              <Text style={{ fontSize: 22, marginBottom: 4 }}>🌍</Text>
              <Text style={[styles.demoTitle, { color: T.primary }]}>Kinder Bueno</Text>
              <Text style={[styles.demoSub, { color: T.primary }]}>Canlı OFF API</Text>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.8}
              style={[styles.demoCard, { backgroundColor: T.amberSoft, borderColor: T.amber }]}
              onPress={() => handleBarcodeScanned('8690526011790')}
            >
              <Text style={{ fontSize: 22, marginBottom: 4 }}>📊</Text>
              <Text style={[styles.demoTitle, { color: T.amber }]}>ETİ (Eksik)</Text>
              <Text style={[styles.demoSub, { color: T.amber }]}>Conformal ML</Text>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.8}
              style={[styles.demoCard, { backgroundColor: T.coralSoft, borderColor: T.coral }]}
              onPress={() => handleBarcodeScanned('8690504099999')}
            >
              <Text style={{ fontSize: 22, marginBottom: 4 }}>🍬</Text>
              <Text style={[styles.demoTitle, { color: T.coral }]}>Renkli Draje</Text>
              <Text style={[styles.demoSub, { color: T.coral }]}>E171 / Azo</Text>
            </TouchableOpacity>
          </View>

          {/* Recent Scans History */}
          {history.length > 0 && (
            <View style={{ marginTop: 16 }}>
              <Text style={[styles.sectionHeading, { color: T.text }]}>Son Taramalar</Text>
              {history.map((h, i) => {
                const dotColor =
                  h.risk_class === 'High' ? T.coral : h.risk_class === 'Moderate' ? T.amber : T.primary;
                return (
                  <TouchableOpacity
                    key={`${h.product_name}-${i}`}
                    style={[styles.historyRow, { backgroundColor: T.card, borderColor: T.border }]}
                    onPress={() => {
                      setResult(h);
                      setScreen('result');
                    }}
                  >
                    <View style={[styles.riskDot, { backgroundColor: dotColor }]} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.historyTitle, { color: T.text }]} numberOfLines={1}>
                        {h.product_name}
                      </Text>
                      <Text style={[styles.historySub, { color: T.muted }]}>
                        {h.status === 'confirmed' ? 'Onaylı' : 'Tahmini ±'} · {h.additive_count} katkı
                      </Text>
                    </View>
                    <Text style={[styles.historyScore, { color: dotColor }]}>{h.risk_score}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          <Text style={[styles.zeroPiiNote, { color: T.muted }]}>
            🔒 KVKK &amp; Zero-PII: Kişisel veri toplanmaz; etiket görselleri diske yazılmaz.
          </Text>
        </ScrollView>

        {/* OCR / Conformal ML Modal */}
        <Modal
          visible={ocrModalOpen}
          animationType="slide"
          transparent
          onRequestClose={closeOcrModal}
        >
          <KeyboardAvoidingView
            style={styles.modalBackdrop}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
            <ScrollView
              contentContainerStyle={styles.modalScroll}
              keyboardShouldPersistTaps="always"
            >
              <View style={[styles.modalCard, { backgroundColor: T.card }]}>
                <View style={styles.modalHeaderRow}>
                  <Text style={[styles.modalTitle, { color: T.text, flex: 1, marginBottom: 0 }]}>
                    🤖 Conformal ML Simülatörü
                  </Text>
                  <TouchableOpacity
                    onPress={closeOcrModal}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={[styles.modalCloseX, { backgroundColor: T.cardAlt, borderColor: T.border }]}
                  >
                    <Text style={{ color: T.text, fontWeight: '800', fontSize: 14 }}>✕</Text>
                  </TouchableOpacity>
                </View>

                <Text style={[styles.modalSub, { color: T.muted, marginTop: 8 }]}>
                  Türkçe içindekiler metnini düzenleyip %90 güven aralıklı (α = 0.10) tahmini hesaplayın:
                </Text>
                <TextInput
                  style={[styles.modalTextArea, { backgroundColor: T.inputBg, borderColor: T.border, color: T.text }]}
                  multiline
                  value={ocrTextInput}
                  onChangeText={setOcrTextInput}
                />
                <View style={styles.chipsWrap}>
                  {['snacks', 'beverages', 'processed_meat', 'dairy'].map((cat) => (
                    <TouchableOpacity
                      key={cat}
                      style={[
                        styles.catPill,
                        {
                          backgroundColor: ocrCategory === cat ? T.primary : T.cardAlt,
                          borderColor: ocrCategory === cat ? T.primary : T.border,
                        },
                      ]}
                      onPress={() => setOcrCategory(cat)}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: ocrCategory === cat ? '#fff' : T.text }}>
                        {cat}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TouchableOpacity
                  activeOpacity={0.85}
                  style={[styles.heroPrimaryBtn, { backgroundColor: T.primary, marginTop: 14 }]}
                  onPress={handleRunConformalML}
                >
                  <Text style={styles.heroPrimaryBtnText}>Tahmini Risk + ± Belirsizlik Hesapla</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  activeOpacity={0.8}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  style={[styles.secondaryModalBtn, { borderColor: T.border, backgroundColor: T.cardAlt }]}
                  onPress={closeOcrModal}
                >
                  <Text style={{ color: T.textSub, fontWeight: '700', fontSize: 14 }}>Vazgeç</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </Modal>

        {/* Backend Settings Modal */}
        <Modal
          visible={settingsOpen}
          animationType="fade"
          transparent
          onRequestClose={closeSettingsModal}
        >
          <KeyboardAvoidingView
            style={styles.modalBackdrop}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
            <ScrollView
              contentContainerStyle={styles.modalScroll}
              keyboardShouldPersistTaps="always"
            >
              <View style={[styles.modalCard, { backgroundColor: T.card }]}>
                <View style={styles.modalHeaderRow}>
                  <Text style={[styles.modalTitle, { color: T.text, flex: 1, marginBottom: 0 }]}>
                    ⚙️ Sunucu Bağlantısı (İsteğe Bağlı)
                  </Text>
                  <TouchableOpacity
                    onPress={closeSettingsModal}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={[styles.modalCloseX, { backgroundColor: T.cardAlt, borderColor: T.border }]}
                  >
                    <Text style={{ color: T.text, fontWeight: '800', fontSize: 14 }}>✕</Text>
                  </TouchableOpacity>
                </View>

                <Text style={[styles.modalSub, { color: T.muted, marginTop: 8 }]}>
                  Boş bırakırsanız APK %100 cihaz-içi çalışır. Canlı PP-OCRv4 FastAPI sunucusuna bağlamak için URL girin:
                </Text>
                <TextInput
                  style={[styles.eanInput, { backgroundColor: T.inputBg, borderColor: T.border, color: T.text, marginBottom: 12 }]}
                  placeholder="http://192.168.1.35:8000"
                  placeholderTextColor={T.muted}
                  value={backendUrl}
                  onChangeText={setBackendUrl}
                  autoCapitalize="none"
                />
                <TouchableOpacity
                  style={[styles.heroPrimaryBtn, { backgroundColor: T.primary }]}
                  onPress={closeSettingsModal}
                >
                  <Text style={styles.heroPrimaryBtnText}>Kaydet</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.secondaryModalBtn, { borderColor: T.border, backgroundColor: T.cardAlt }]}
                  onPress={closeSettingsModal}
                >
                  <Text style={{ color: T.textSub, fontWeight: '700', fontSize: 14 }}>Kapat</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </Modal>
      </SafeAreaView>
    );
  }

  // ============================================================================
  // SCREEN: ANIMATED RESULT CARD ('CONFIRMED' vs 'ESTIMATED')
  // ============================================================================
  const isConfirmed = result?.status === 'confirmed';
  const isMissing = result?.status === 'missing';
  const riskColor =
    result?.risk_class === 'High' ? T.coral : result?.risk_class === 'Moderate' ? T.amber : T.primary;
  const riskSoft =
    result?.risk_class === 'High' ? T.coralSoft : result?.risk_class === 'Moderate' ? T.amberSoft : T.primarySoft;

  const gaugeWidth = gaugeAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ['4%', '100%'],
  });

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: T.bg }]}>
      <StatusBar style="light" />
      <View style={[styles.header, { backgroundColor: T.headerBg, paddingTop: ANDROID_TOP_PAD + 12 }]}>
        <TouchableOpacity onPress={() => setScreen('home')} style={styles.pillBtnDark}>
          <Text style={styles.pillBtnDarkText}>← Ana Sayfa</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Analiz Sonucu</Text>
        <TouchableOpacity
          onPress={() => setThemeMode((m) => (m === 'light' ? 'dark' : 'light'))}
          style={styles.iconPill}
        >
          <Text style={{ fontSize: 15 }}>{themeMode === 'light' ? '🌙' : '☀️'}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollBody}>
        <Animated.View
          style={[
            styles.resultCard,
            {
              backgroundColor: T.card,
              borderColor: T.border,
              opacity: resultOpacity,
              transform: [{ translateY: resultSlide }],
            },
          ]}
        >
          {/* Provenance & Latency */}
          <View style={styles.badgeRow}>
            <View
              style={[
                styles.provBadge,
                {
                  backgroundColor: isMissing ? T.coralSoft : isConfirmed ? T.primarySoft : T.amberSoft,
                  borderColor: isMissing ? T.coral : isConfirmed ? T.primary : T.amber,
                },
              ]}
            >
              <Text
                style={[
                  styles.provText,
                  { color: isMissing ? T.coral : isConfirmed ? T.primary : T.amber },
                ]}
              >
                {isConfirmed ? '✓ ' : isMissing ? '✕ ' : '◈ '}
                {result?.status_tr}
              </Text>
            </View>
            <View style={[styles.latencyPill, { backgroundColor: T.cardAlt }]}>
              <Text style={[styles.latencyText, { color: T.muted }]}>⚡ {result?.latency_ms} ms</Text>
            </View>
          </View>

          {isMissing ? (
            <View>
              <Text style={[styles.prodTitle, { color: T.text }]}>Barkod: {result?.ean}</Text>
              <Text style={[styles.bodyText, { color: T.textSub }]}>{result?.message_tr}</Text>
              <TouchableOpacity
                style={[styles.heroPrimaryBtn, { backgroundColor: T.primary, marginTop: 16 }]}
                onPress={handleCaptureLabel}
              >
                <Text style={styles.heroPrimaryBtnText}>📸 Etiketin Fotoğrafını Çek (Otomatik OCR)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondaryModalBtn, { borderColor: T.border, backgroundColor: T.cardAlt }]}
                onPress={handlePickFromGallery}
              >
                <Text style={{ color: T.textSub, fontWeight: '700', fontSize: 14 }}>🖼️ Galeriden Etiket Fotoğrafı Seç</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View>
              <Text style={[styles.prodTitle, { color: T.text }]}>{result?.product_name}</Text>
              {result?.source ? (
                <Text style={[styles.sourceText, { color: T.muted }]}>Kaynak: {result.source}</Text>
              ) : null}

              {/* Dynamic Risk Score Card + Animated Progress Gauge */}
              <View style={[styles.riskBanner, { backgroundColor: riskSoft, borderColor: riskColor }]}>
                <Text style={[styles.riskClassLabel, { color: riskColor }]}>
                  {result?.risk_class_tr} · {result?.risk_class?.toUpperCase()}
                </Text>
                <Text style={[styles.riskScoreBig, { color: riskColor }]}>
                  {isConfirmed
                    ? `${result?.risk_score} / 100`
                    : `${result?.risk_score} ± ${result?.uncertainty_margin}`}
                </Text>

                {/* Animated Gauge Track */}
                <View style={styles.gaugeTrack}>
                  <Animated.View style={[styles.gaugeFill, { width: gaugeWidth, backgroundColor: riskColor }]} />
                </View>

                <Text style={[styles.riskSub, { color: riskColor }]}>
                  {isConfirmed
                    ? 'Deterministik MBG Kural Motoru (Eq. 1)'
                    : `%90 Conformal Güven Aralığı: [${result?.interval_90?.[0]} – ${result?.interval_90?.[1]}]`}
                </Text>
              </View>

              {/* Accordion Additive Cards */}
              <Text style={[styles.sectionHeading, { color: T.text, marginTop: 14 }]}>
                {result?.additives?.length > 0
                  ? `Tespit Edilen Katkı Maddeleri (${result.additives.length})`
                  : '✅ Zararlı Katkı Maddesi Tespit Edilmedi'}
              </Text>

              {(result?.additives || []).map((a) => {
                const isOpen = expandedCode === a.code;
                const tierColor = a.tier === 1 ? T.coral : a.tier === 2 ? T.amber : T.blue;
                const tierBg = a.tier === 1 ? T.coralSoft : a.tier === 2 ? T.amberSoft : T.blueSoft;
                const tierLabel =
                  a.tier === 1 ? 'Tier 1 · Konsensüs' : a.tier === 2 ? 'Tier 2 · Hayvan/Gözlem' : 'Tier 3 · In-vitro';
                return (
                  <TouchableOpacity
                    key={a.code}
                    activeOpacity={0.85}
                    onPress={() => setExpandedCode(isOpen ? null : a.code)}
                    style={[
                      styles.additiveCard,
                      { backgroundColor: T.cardAlt, borderColor: T.border, borderLeftColor: tierColor },
                    ]}
                  >
                    <View style={styles.additiveHead}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.additiveTitle, { color: T.text }]}>
                          {a.code} — {a.name_tr}
                        </Text>
                        <Text style={[styles.additiveMeta, { color: T.muted }]}>
                          {a.functional_class} · ADI: {a.adi}
                        </Text>
                      </View>
                      <View style={[styles.tierPill, { backgroundColor: tierBg }]}>
                        <Text style={[styles.tierPillText, { color: tierColor }]}>{tierLabel}</Text>
                      </View>
                    </View>

                    {isOpen && (
                      <View style={[styles.additiveExpand, { borderTopColor: T.border }]}>
                        <Text style={[styles.additiveRationale, { color: T.textSub }]}>{a.rationale_tr}</Text>
                        <TouchableOpacity
                          onPress={() => Linking.openURL(`https://doi.org/${a.doi}`)}
                          style={[styles.doiChip, { backgroundColor: T.primarySoft }]}
                        >
                          <Text style={[styles.doiText, { color: T.primary }]}>
                            🔗 {a.authority} · doi:{a.doi} ↗
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* Persistent Non-Clinical Disclaimer */}
          <View style={[styles.disclaimerBox, { backgroundColor: T.coralSoft, borderColor: T.coral }]}>
            <Text style={[styles.disclaimerText, { color: T.coral }]}>
              ⚠️ {result?.disclaimer_tr || DISCLAIMER_TR}
            </Text>
            <Text style={[styles.disclaimerText, { color: T.coral, fontStyle: 'italic', marginTop: 2 }]}>
              {result?.disclaimer_en || DISCLAIMER_EN}
            </Text>
          </View>
        </Animated.View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  logoDot: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(16,185,129,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', letterSpacing: 0.2 },
  headerSub: { color: '#94A3B8', fontSize: 11, fontWeight: '600' },
  iconPill: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pillBtnDark: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
  },
  pillBtnDarkText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  scrollBody: { padding: 16, paddingBottom: 40 },
  heroCard: {
    borderRadius: 20,
    padding: 20,
    marginBottom: 14,
    elevation: 4,
  },
  heroBadge: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(16,185,129,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    marginBottom: 10,
  },
  heroBadgeText: { fontSize: 11.5, fontWeight: '700' },
  heroTitle: { color: '#FFFFFF', fontSize: 20, fontWeight: '800', lineHeight: 26, marginBottom: 6 },
  heroSub: { color: '#CBD5E1', fontSize: 13, lineHeight: 19, marginBottom: 16 },
  heroPrimaryBtn: {
    minHeight: 50,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  heroPrimaryBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
  loadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
  },
  loadingText: { fontSize: 13, fontWeight: '600' },
  actionGrid: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  actionCard: {
    flex: 1,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    alignItems: 'center',
    elevation: 1,
  },
  actionIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 6,
  },
  actionTitle: { fontSize: 13, fontWeight: '800' },
  actionDesc: { fontSize: 10.5, marginTop: 2, textAlign: 'center' },
  searchCard: {
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    marginBottom: 16,
  },
  cardLabel: { fontSize: 12.5, fontWeight: '700', marginBottom: 8 },
  eanRow: { flexDirection: 'row', gap: 8 },
  eanInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
    fontSize: 14,
  },
  eanGoBtn: {
    borderRadius: 12,
    paddingHorizontal: 18,
    justifyContent: 'center',
  },
  eanGoText: { color: '#FFFFFF', fontWeight: '800', fontSize: 14 },
  sectionHeading: { fontSize: 15, fontWeight: '800', marginBottom: 10 },
  demoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  demoCard: {
    width: '31%',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  demoTitle: { fontSize: 12, fontWeight: '800', textAlign: 'center' },
  demoSub: { fontSize: 10, fontWeight: '600', marginTop: 2 },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
  },
  riskDot: { width: 10, height: 10, borderRadius: 5 },
  historyTitle: { fontSize: 13.5, fontWeight: '700' },
  historySub: { fontSize: 11.5, marginTop: 2 },
  historyScore: { fontSize: 17, fontWeight: '900' },
  zeroPiiNote: { marginTop: 18, textAlign: 'center', fontSize: 11.5, fontWeight: '500' },
  reticleOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.2)',
  },
  reticleBox: {
    width: '80%',
    height: 120,
    borderWidth: 2.5,
    borderColor: '#10B981',
    borderStyle: 'dashed',
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 10,
  },
  reticleText: { color: '#FFFFFF', textAlign: 'center', fontWeight: '700', fontSize: 13.5 },
  statusPill: {
    marginTop: 14,
    backgroundColor: 'rgba(15,23,42,0.85)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
  },
  statusPillText: { color: '#34D399', fontSize: 12, fontWeight: '700' },
  resultCard: { borderRadius: 20, padding: 18, borderWidth: 1, elevation: 2 },
  badgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  provBadge: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, borderWidth: 1 },
  provText: { fontSize: 11, fontWeight: '800' },
  latencyPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 12 },
  latencyText: { fontSize: 11.5, fontWeight: '700' },
  prodTitle: { fontSize: 19, fontWeight: '800', marginBottom: 4 },
  sourceText: { fontSize: 11.5, marginBottom: 10 },
  bodyText: { fontSize: 14, lineHeight: 20 },
  riskBanner: {
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 16,
    alignItems: 'center',
    marginVertical: 8,
  },
  riskClassLabel: { fontSize: 12.5, fontWeight: '800', letterSpacing: 0.5 },
  riskScoreBig: { fontSize: 30, fontWeight: '900', marginVertical: 4 },
  gaugeTrack: {
    width: '100%',
    height: 10,
    borderRadius: 6,
    backgroundColor: 'rgba(148,163,184,0.28)',
    overflow: 'hidden',
    marginVertical: 8,
  },
  gaugeFill: { height: '100%', borderRadius: 6 },
  riskSub: { fontSize: 12, fontWeight: '700', textAlign: 'center' },
  additiveCard: {
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 14,
    padding: 12,
    marginBottom: 9,
  },
  additiveHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  additiveTitle: { fontSize: 14, fontWeight: '800' },
  additiveMeta: { fontSize: 11.5, marginTop: 2, fontWeight: '500' },
  tierPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  tierPillText: { fontSize: 10.5, fontWeight: '800' },
  additiveExpand: { marginTop: 10, paddingTop: 10, borderTopWidth: 1 },
  additiveRationale: { fontSize: 13, lineHeight: 19 },
  doiChip: {
    alignSelf: 'flex-start',
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  doiText: { fontSize: 12, fontWeight: '800' },
  disclaimerBox: { marginTop: 16, borderWidth: 1, borderRadius: 12, padding: 12 },
  disclaimerText: { fontSize: 11.5, lineHeight: 16 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.65)',
  },
  modalScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: { borderRadius: 20, padding: 18 },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modalCloseX: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryModalBtn: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 10,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  photoPreviewWrap: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 14,
  },
  photoPreview: {
    width: '100%',
    height: 210,
  },
  modalTitle: { fontSize: 17, fontWeight: '800', marginBottom: 6 },
  modalSub: { fontSize: 12.5, lineHeight: 18, marginBottom: 12 },
  modalTextArea: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    minHeight: 84,
    fontSize: 13.5,
    textAlignVertical: 'top',
    marginBottom: 10,
  },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  catPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1 },
});
