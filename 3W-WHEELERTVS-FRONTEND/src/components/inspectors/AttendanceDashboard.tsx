import React, { useState, useEffect } from "react";
import { apiClient } from "../../api/client";
import {
  MapPin,
  Clock,
  CheckCircle2,
  AlertCircle,
  History,
  LogOut,
  LogIn,
  Loader2,
  Calendar,
  Navigation,
  Eye,
  UtensilsCrossed,
} from "lucide-react";
import { useAttendanceStatus } from "../../context/AttendanceContext";
const formatLocalTime = (dateInput: string | Date | null | undefined) => {
  if (!dateInput) return '-';

  try {
    // 🔥 Check if it's a time string (like "09:00" or "09:00 AM")
    if (typeof dateInput === 'string') {
      const timeMatch = dateInput.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
      if (timeMatch) {
        // It's a time string, return it as-is
        let hours = parseInt(timeMatch[1]);
        const minutes = parseInt(timeMatch[2]);
        const ampm = timeMatch[3]?.toUpperCase();

        // Convert to 24-hour format if needed
        if (ampm === 'PM' && hours !== 12) hours += 12;
        if (ampm === 'AM' && hours === 12) hours = 0;

        // Format consistently
        return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
      }

      // Try parsing as full date
      const date = new Date(dateInput);
      if (!isNaN(date.getTime())) {
        return date.toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'Asia/Kolkata'
        });
      }

      return '-';
    }

    // If it's a Date object
    if (dateInput instanceof Date) {
      return dateInput.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Kolkata'
      });
    }

    return '-';
  } catch (error) {
    console.error('Error formatting date:', error);
    return '-';
  }
};

// 🟢 ADD THIS FOR DATE FORMATTING
const formatLocalDate = (dateInput: string | Date | null | undefined) => {
  if (!dateInput) return '-';

  try {
    const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
    if (isNaN(date.getTime())) return '-';

    return date.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'Asia/Kolkata'
    });
  } catch (error) {
    console.error('Error formatting date:', error);
    return '-';
  }
};

export default function AttendanceDashboard({
  showAllHistory = false,
}: {
  showAllHistory?: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [punching, setPunching] = useState(false);
  const [status, setStatus] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [location, setLocation] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
  } | null>(null);
  const [locError, setLocError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const {
    refreshStatus,
    canCheckIn: contextCanCheckIn,
    checkInCooldownRemainingMs,
    isOnLunchBreak,
    lunchBreakTaken,
    lunchRemainingSeconds,
    startLunch,
    endLunch,
  } = useAttendanceStatus();

  // OTP Verification
  const [showOTPScreen, setShowOTPScreen] = useState(false);
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpSending, setOtpSending] = useState(false);

  // Geofence config - from tenant settings
  const [officeLocation, setOfficeLocation] = useState<{
    lat: number;
    lng: number;
    radius?: number;
  } | null>(null);

  // Fetch office location from tenant settings
  useEffect(() => {
    const fetchOfficeLocation = async () => {
      try {
        const response = await apiClient.getOfficeLocation();
        if (response.success && response.data) {
          setOfficeLocation({
            lat: response.data.lat,
            lng: response.data.lng,
            radius: response.data.radius || 500,
          });
        }
      } catch (error) {
        console.error("Error fetching office location:", error);
      }
    };
    fetchOfficeLocation();
  }, []);

  const OFFICE_LOCATION =
    officeLocation && officeLocation.lat && officeLocation.lng
      ? { lat: officeLocation.lat, lng: officeLocation.lng }
      : { lat: 12.94556, lng: 78.8754 };

  const ALLOWED_RADIUS_METERS = officeLocation?.radius || 500;

  // Calculate distance between two coordinates (Haversine formula)
  const getDistance = (
    lat1: number,
    lng1: number,
    lat2: number,
    lng2: number,
  ) => {
    const R = 6371e3; // Earth radius in meters
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lng2 - lng1) * Math.PI) / 180;

    const a =
      Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c; // Distance in meters
  };

  // Check if user is within allowed radius
  const isWithinRadius = location
    ? getDistance(
      location.lat,
      location.lng,
      OFFICE_LOCATION.lat,
      OFFICE_LOCATION.lng,
    ) <= ALLOWED_RADIUS_METERS
    : false;

  useEffect(() => {
    fetchStatus();
    fetchHistory();
    requestLocation();
  }, [showAllHistory]);

  const fetchStatus = async () => {
    try {
      const response = await apiClient.getMyHRAttendanceStatus();
      console.log("My status response:", response);
      console.log("response.data:", response?.data);

      // Backend returns { success: true, data: { shift, attendance, canCheckIn, canCheckOut } }
      if (response?.data) {
        setStatus(response.data);
        console.log("Set status with data:", response.data);
        console.log("Shift:", response.data.shift);
        console.log("Attendance:", response.data.attendance);
      } else if (response && response.shift !== undefined) {
        setStatus(response);
      }
    } catch (error) {
      console.error("Error fetching status:", error);
    } finally {
      setLoading(false);
    }
  };

  const fetchHistory = async (page = 1) => {
    try {
      const limit = showAllHistory ? 50 : 10;
      const response = await apiClient.getMyHRAttendanceHistory({
        page,
        limit,
      });
      console.log("=== fetchHistory response ===");
      console.log("response:", response);

      // API client returns data.data directly, so response is { history: [...] }
      if (response && response.history) {
        console.log("history data:", response.history);
        setHistory(response.history);
      } else {
        console.log("No history in response");
      }
    } catch (error) {
      console.error("Error fetching history:", error);
    }
  };

  const requestLocation = () => {
    setLocError(null);
    if (!navigator.geolocation) {
      setLocError("Geolocation is not supported by your browser");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
      },
      (err) => {
        setLocError(
          "Location permission denied. Please enable GPS to mark attendance.",
        );
      },
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 },
    );
  };

  const handlePunchIn = async () => {
    if (!location) {
      setStatusMessage({
        type: "error",
        text: "Location required. Please enable GPS.",
      });
      requestLocation();
      return;
    }

    // Check if within geofence
    const distance = getDistance(
      location.lat,
      location.lng,
      OFFICE_LOCATION.lat,
      OFFICE_LOCATION.lng,
    );
    if (distance > ALLOWED_RADIUS_METERS) {
      setStatusMessage({
        type: "error",
        text: `You must be within ${ALLOWED_RADIUS_METERS}m of office to check-in. You are ${Math.round(distance)}m away.`,
      });
      return;
    }

    // if (location.accuracy > 50) {
    //   if (
    //     !window.confirm(
    //       `GPS accuracy is low (${Math.round(location.accuracy)}m). Proceed anyway?`,
    //     )
    //   )
    //     return;
    // }

    // Show OTP screen
    setShowOTPScreen(true);
    sendOTP();
  };

  const sendOTP = async () => {
    setOtpSending(true);
    try {
      await apiClient.sendAttendanceOTP();
      setOtpSent(true);
      setStatusMessage({
        type: "success",
        text: "OTP sent to your mobile number!",
      });
    } catch (error: any) {
      setStatusMessage({
        type: "error",
        text: error.message || "Failed to send OTP",
      });
    } finally {
      setOtpSending(false);
    }
  };

  const verifyOTPAndCheckIn = async () => {
    // Allow empty OTP (skip OTP verification)
    if (otp.length > 0 && otp.length !== 4) {
      setStatusMessage({
        type: "error",
        text: "Please enter valid 4-digit OTP or leave empty to skip",
      });
      return;
    }

    setPunching(true);
    setShowOTPScreen(false);
    try {
      await apiClient.checkIn({
        lat: location!.lat,
        lng: location!.lng,
        accuracy: location!.accuracy,
        otp: otp.length === 4 ? otp : undefined,
      });
      setStatusMessage({ type: "success", text: "Check-in successful!" });
      setOtp("");
      setOtpSent(false);
      fetchStatus();
      fetchHistory();
      refreshStatus();
    } catch (error: any) {
      setStatusMessage({
        type: "error",
        text: error.message || "Check-in failed",
      });
    } finally {
      setPunching(false);
    }
  };

  const handlePunchOut = async () => {
    const coords = location || { lat: 0, lng: 0, accuracy: 0 };

    setPunching(true);
    try {
      await apiClient.checkOut({
        lat: coords.lat,
        lng: coords.lng,
        accuracy: coords.accuracy,
      });
      setStatusMessage({ type: "success", text: "Check-out successful!" });
      fetchStatus();
      fetchHistory();
      refreshStatus();
    } catch (error: any) {
      setStatusMessage({
        type: "error",
        text: error.message || "Check-out failed",
      });
    } finally {
      setPunching(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-gray-50 p-6">
        <Loader2 className="animate-spin text-blue-600 mb-4" size={48} />
        <p className="text-gray-600 font-medium">Loading your dashboard...</p>
      </div>
    );
  }

  const shift = status?.shift;
  const attendance = status?.attendance;
  const currentTime = formatLocalTime(new Date());
  return (
    <div className="p-4 md:p-8 bg-gray-50 min-h-screen">
      <div className="max-w-xl mx-auto space-y-6">
        {/* Header/Status */}
        <div className="bg-white rounded-3xl p-6 shadow-sm border border-gray-100 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">
              Hello, Inspector
            </h1>
            <p className="text-gray-500 text-sm">{new Date().toDateString()}</p>
          </div>
          <div className="text-right">
            <div className="text-2xl font-black text-blue-600">
              {currentTime}
            </div>
            <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
              Local Time
            </p>
          </div>
        </div>

        {/* Shift Card */}
        <div className="bg-gradient-to-br from-blue-600 to-blue-800 rounded-3xl p-6 text-white shadow-xl shadow-blue-200">
          <div className="flex items-center gap-3 mb-4">
            <Clock size={24} className="text-blue-200" />
            <span className="font-bold opacity-80">Detected Shift</span>
          </div>

          {shift ? (
            <div className="space-y-4">
              <div className="text-3xl font-black">{shift.displayName}</div>
              <div className="flex items-center gap-4 text-blue-100 font-medium bg-white/10 p-3 rounded-2xl border border-white/10">
                <div className="flex-1">
                  <div className="text-xs uppercase opacity-70">Start</div>
                  <div className="text-lg">{formatLocalTime(shift.startTime)}</div>
                </div>
                <div className="h-8 w-px bg-white/20"></div>
                <div className="flex-1">
                  <div className="text-xs uppercase opacity-70">End</div>
                  <div className="text-lg">{formatLocalTime(shift.endTime)}</div>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white/10 p-4 rounded-2xl border border-white/10 text-center">
              <AlertCircle className="mx-auto mb-2 opacity-80" />
              <p className="font-bold">
                No active shift found for current time.
              </p>
              <p className="text-xs text-blue-200 mt-1">
                Check-in is only available during defined shift hours.
              </p>
            </div>
          )}
        </div>

        {/* Action Section */}
        <div className="bg-white rounded-3xl p-6 shadow-sm border border-gray-200">
          {locError && (
            <div className="mb-4 p-3 bg-red-50 border border-red-100 rounded-2xl flex items-start gap-3 text-red-700 text-sm">
              <AlertCircle className="shrink-0 mt-0.5" size={18} />
              <div>
                <p className="font-bold">Location Error</p>
                <p className="opacity-80">{locError}</p>
                <button
                  onClick={requestLocation}
                  className="mt-2 text-red-800 font-black underline"
                >
                  Try Again
                </button>
              </div>
            </div>
          )}

          {statusMessage && (
            <div
              className={`mb-4 p-3 rounded-2xl flex items-center gap-3 text-sm ${statusMessage.type === "success"
                ? "bg-green-50 border border-green-100 text-green-700"
                : "bg-red-50 border border-red-100 text-red-700"
                }`}
            >
              {statusMessage.type === "success" ? (
                <CheckCircle2 size={18} />
              ) : (
                <AlertCircle size={18} />
              )}
              <p className="font-bold">{statusMessage.text}</p>
            </div>
          )}

          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between text-xs font-medium">
              <div className="flex items-center gap-2">
                <span className={shift ? "text-green-600" : "text-red-500"}>
                  {shift ? "✓ Shift Detected" : "✗ No Shift"}
                </span>
                <span className={location ? "text-green-600" : "text-red-500"}>
                  {location ? "✓ GPS" : "✗ No GPS"}
                </span>
                <span
                  className={isWithinRadius ? "text-green-600" : "text-red-500"}
                >
                  {isWithinRadius ? "✓ In Range" : "✗ Out of Range"}
                </span>
              </div>
              {location && (
                <span className="text-gray-400 text-[10px]">
                  {getDistance(
                    location.lat,
                    location.lng,
                    OFFICE_LOCATION.lat,
                    OFFICE_LOCATION.lng,
                  ).toFixed(0)}
                  m away
                </span>
              )}
            </div>

            {!attendance?.checkInTime || attendance?.checkOutTime ? (
              <div className="space-y-4">
                {attendance?.checkOutTime && (
                  <div className="p-4 bg-gray-50 border border-gray-200 rounded-2xl text-center space-y-2">
                    <p className="text-xs text-gray-500 font-bold uppercase tracking-widest">
                      Last Clocked Out At
                    </p>
                    <p className="text-xl font-black text-gray-800">
                      {formatLocalTime(attendance.checkOutTime)}
                    </p>
                    <p className="text-xs text-gray-500 font-medium">
                      Total Working Hours: <span className="font-bold text-gray-700">{attendance.workingHours} hrs</span>
                    </p>
                  </div>
                )}
                {(!attendance?.checkOutTime || (contextCanCheckIn && checkInCooldownRemainingMs <= 0)) ? (
                  <button
                    disabled={!shift || !location || !isWithinRadius || punching}
                    onClick={handlePunchIn}
                    className="w-full h-20 bg-green-600 hover:bg-green-700 disabled:bg-gray-200 text-white rounded-3xl font-black text-xl shadow-lg shadow-green-100 transition-all flex items-center justify-center gap-3 active:scale-95"
                  >
                    {punching ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <LogIn size={28} />
                    )}
                    {attendance?.checkOutTime ? "Clock In Again" : "Clock In"}
                  </button>
                ) : (
                  <div className="p-4 bg-slate-100 border border-slate-200 rounded-2xl text-center">
                    <p className="text-sm font-bold text-slate-700">
                      Checked Out — Check-In available in{" "}
                      {Math.floor(Math.ceil(checkInCooldownRemainingMs / 60000) / 60)}h{" "}
                      {Math.ceil(checkInCooldownRemainingMs / 60000) % 60}m
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      8-hour rest period active after check-out
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="p-4 bg-blue-50 border border-blue-100 rounded-2xl text-center">
                  <p className="text-xs text-blue-600 font-bold uppercase tracking-widest mb-1">
                    Clocked In At
                  </p>
                  <p className="text-2xl font-black text-blue-900">
                    {formatLocalTime(attendance.checkInTime)}
                  </p>
                  <p className="text-xs text-blue-400 mt-1 flex items-center justify-center gap-1">
                    <MapPin size={12} />{" "}
                    {attendance.checkInPlace || "Location Captured"}
                  </p>
                </div>
                {isOnLunchBreak ? (
                  <button
                    disabled={punching}
                    onClick={async () => {
                      setPunching(true);
                      const res = await endLunch();
                      if (res.success) {
                        setStatusMessage({ type: "success", text: "Lunch break ended!" });
                        fetchStatus();
                      } else {
                        setStatusMessage({ type: "error", text: res.message || "Failed to end lunch break" });
                      }
                      setPunching(false);
                    }}
                    className="w-full h-14 bg-amber-300 hover:bg-amber-400 text-amber-950 rounded-2xl font-bold text-base transition-all flex items-center justify-center gap-2"
                  >
                    <UtensilsCrossed size={20} />
                    End Lunch Break ({String(Math.floor(lunchRemainingSeconds / 60)).padStart(2, "0")}:{String(lunchRemainingSeconds % 60).padStart(2, "0")} left)
                  </button>
                ) : !lunchBreakTaken ? (
                  <button
                    disabled={punching}
                    onClick={async () => {
                      setPunching(true);
                      const res = await startLunch();
                      if (res.success) {
                        setStatusMessage({ type: "success", text: "Lunch break started (45 mins)!" });
                        fetchStatus();
                      } else {
                        setStatusMessage({ type: "error", text: res.message || "Failed to start lunch break" });
                      }
                      setPunching(false);
                    }}
                    className="w-full h-14 bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-900 rounded-2xl font-bold text-base transition-all flex items-center justify-center gap-2"
                  >
                    <UtensilsCrossed size={20} />
                    Lunch Break (45 mins)
                  </button>
                ) : null}
                <button
                  disabled={punching}
                  onClick={handlePunchOut}
                  className="w-full h-20 bg-red-600 hover:bg-red-700 disabled:bg-gray-200 text-white rounded-3xl font-black text-xl shadow-lg shadow-red-100 transition-all flex items-center justify-center gap-3 active:scale-95"
                >
                  {punching ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <LogOut size={28} />
                  )}
                  Clock Out
                </button>
              </div>
            )}
          </div>
        </div>

        {/* History Section */}
        <div className="space-y-4">
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-2">
              <History size={20} className="text-gray-400" />
              <h2 className="font-bold text-gray-700 uppercase tracking-widest text-sm">
                Recent Activity
              </h2>
            </div>
            {history && history.length > 0 && (
              <button
                onClick={() => (window.location.href = "/inspector/attendance")}
                className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1"
              >
                <Eye size={14} />
                View All
              </button>
            )}
          </div>

          <div className="space-y-3">
            {history?.length === 0 ? (
              <div className="bg-white p-8 border border-dashed rounded-3xl text-center text-gray-400 flex flex-col items-center gap-2">
                <Calendar size={32} />
                <p>No attendance history found.</p>
              </div>
            ) : (
              history?.map((item) => (
                <div
                  key={item._id}
                  className="bg-white p-4 rounded-3xl shadow-sm border border-gray-100 flex items-center gap-4"
                >
                  <div
                    className={`w-12 h-12 rounded-2xl flex items-center justify-center ${item.status === "present"
                      ? "bg-green-50 text-green-600"
                      : item.status === "late"
                        ? "bg-yellow-50 text-yellow-600"
                        : "bg-orange-50 text-orange-600"
                      }`}
                  >
                    {item.status === "present" ? (
                      <CheckCircle2 size={24} />
                    ) : (
                      <AlertCircle size={24} />
                    )}
                  </div>
                  <div className="flex-1 overflow-hidden">
                    <div className="font-bold text-gray-900">
                      {formatLocalDate(item.date)}
                    </div>
                    <div className="text-xs text-gray-400 flex items-center gap-3 mt-1">
                      <span className="flex items-center gap-1">
                        <LogIn size={12} />{" "}
                        {item.checkInTime ? formatLocalTime(item.checkInTime) : "-"}
                      </span>
                      <span className="flex items-center gap-1">
                        <LogOut size={12} />{" "}
                        {item.checkOutTime ? formatLocalTime(item.checkOutTime) : "-"}

                      </span>
                    </div>
                  </div>
                  <div
                    className={`px-2 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider ${item.status === "present"
                      ? "bg-green-100 text-green-700"
                      : item.status === "late"
                        ? "bg-yellow-100 text-yellow-700"
                        : "bg-orange-100 text-orange-700"
                      }`}
                  >
                    {item.status}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

{/* OTP Verification Modal */}
         {showOTPScreen && (
           <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
             <div
               className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm"
               onClick={() => setShowOTPScreen(false)}
             ></div>
             <div className="relative bg-white rounded-[2rem] w-full max-w-sm overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200 p-6">
               <h2 className="text-xl font-bold text-gray-900 mb-2">
                 Verify OTP
               </h2>
<p className="text-gray-500 text-sm mb-4">
                  Enter the 4-digit OTP sent to your mobile number (optional).
                </p>

               <div className="space-y-4">
                 <div>
                   <input
                     type="text"
                     maxLength={4}
                     value={otp}
                     onChange={(e) =>
                       setOtp(e.target.value.replace(/\D/g, "").slice(0, 4))
                     }
                     placeholder="Enter 4-digit OTP (optional)"
                     className="w-full text-center text-2xl tracking-widest border border-gray-200 rounded-xl px-4 py-3 font-black"
                   />
                 </div>

                 <button
                   disabled={punching}
                   onClick={verifyOTPAndCheckIn}
                   className="w-full h-14 bg-green-600 hover:bg-green-700 disabled:bg-gray-200 text-white rounded-xl font-bold text-lg"
                 >
                   {punching ? (
                     <Loader2 className="animate-spin mx-auto" />
                   ) : (
                     otp.length === 0 ? "Clock In Without OTP" : "Verify & Clock In"
                   )}
                 </button>

                 <button
                   type="button"
                   onClick={() => {
                     setShowOTPScreen(false);
                     setOtp("");
                   }}
                   className="w-full text-gray-500 text-sm hover:text-gray-700"
                 >
                   Cancel
                 </button>
               </div>
             </div>
           </div>
         )}
      </div>
    </div>
  );
}
