// ===== Toast Notification Helper =====
function showToast(message, type) {
  type = type || "success";
  var container = document.getElementById("toastContainer");
  if (!container) return;

  var iconClass = type === "success" ? "fa-check-circle"
    : type === "error" ? "fa-exclamation-circle"
    : "fa-info-circle";

  var toast = document.createElement("div");
  toast.className = "toast-notification toast-" + type;
  toast.innerHTML =
    '<i class="fas ' + iconClass + ' toast-icon"></i>' +
    '<span class="toast-message">' + message + '</span>' +
    '<button class="toast-close" type="button">&times;</button>';

  container.appendChild(toast);

  // Trigger animation
  setTimeout(function () { toast.classList.add("show"); }, 10);

  // Close button
  toast.querySelector(".toast-close").addEventListener("click", function () {
    toast.classList.remove("show");
    toast.classList.add("hide");
    setTimeout(function () { toast.remove(); }, 400);
  });

  // Auto dismiss after 3s
  setTimeout(function () {
    toast.classList.remove("show");
    toast.classList.add("hide");
    setTimeout(function () { toast.remove(); }, 400);
  }, 3000);
}

// ===== Auto-dismiss server-rendered toasts =====
document.addEventListener("DOMContentLoaded", function () {
  document.querySelectorAll(".toast-notification.show").forEach(function (toast) {
    // Close button
    var closeBtn = toast.querySelector(".toast-close");
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        toast.classList.remove("show");
        toast.classList.add("hide");
        setTimeout(function () { toast.remove(); }, 400);
      });
    }
    // Auto dismiss after 3s
    setTimeout(function () {
      toast.classList.remove("show");
      toast.classList.add("hide");
      setTimeout(function () { toast.remove(); }, 400);
    }, 3000);
  });
});

// ===== Quantity Controls (dùng chung cho detail + cart) =====
document.addEventListener("DOMContentLoaded", function () {
  // Quantity +/- buttons
  document.querySelectorAll(".quantity-minus").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var input = this.closest(".quantity-control").querySelector(".quantity-input");
      var val = parseInt(input.value) || 1;
      if (val > 1) {
        input.value = val - 1;
        // Trigger change for cart page
        input.dispatchEvent(new Event("change"));
      }
    });
  });

  document.querySelectorAll(".quantity-plus").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var input = this.closest(".quantity-control").querySelector(".quantity-input");
      var val = parseInt(input.value) || 1;
      var max = parseInt(input.getAttribute("max")) || 999;
      if (val < max) {
        input.value = val + 1;
        input.dispatchEvent(new Event("change"));
      }
    });
  });

  // ===== AJAX Add To Cart =====
  const addToCartForms = document.querySelectorAll('form[action^="/cart/add/"]');
  if (addToCartForms.length > 0) {
    addToCartForms.forEach(form => {
      form.addEventListener('submit', function (e) {
        // Nếu click nút "Mua ngay" (có querySelector value='true') thì để trình duyệt chuyển trang bình thường
        const submitter = e.submitter;
        if (submitter && submitter.name === 'buyNow' && submitter.value === 'true') {
          return; // Không chặn, cho phép form submit gốc tới /checkout
        }

        e.preventDefault(); // Chặn hành vi load lại trang cho nút "Thêm vào giỏ"

        const actionUrl = form.getAttribute('action');
        const quantityInput = form.querySelector('input[name="quantity"]');
        const quantity = quantityInput ? parseInt(quantityInput.value) : 1;
        
        // Tìm variantId: ưu tiên radio đã chọn, sau đó tới input có tên variantId
        let variantId = "";
        const variantInputChecked = form.querySelector('input[name="variantId"]:checked');
        if (variantInputChecked) {
          variantId = variantInputChecked.value;
        } else {
          const variantInput = form.querySelector('input[name="variantId"]');
          if (variantInput) {
            variantId = variantInput.value;
          }
        }

        fetch(actionUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json'
          },
          body: JSON.stringify({ quantity: quantity, variantId: variantId })
        })
          .then(res => res.json())
          .then(data => {
            if (data.success) {
              // Cập nhật số trên icon giỏ hàng
              const miniCartBadge = document.getElementById('miniCartBadge');
              if (miniCartBadge) {
                miniCartBadge.textContent = data.cartTotalQuantity;
              }
              const mobileCartBadge = document.getElementById('mobileCartBadge');
              if (mobileCartBadge) {
                mobileCartBadge.textContent = data.cartTotalQuantity;
              }
              const bottomNavCartBadge = document.getElementById('bottomNavCartBadge');
              if (bottomNavCartBadge) {
                bottomNavCartBadge.textContent = data.cartTotalQuantity;
              }
              // Toast thông báo
              if (typeof showToast === 'function') {
                showToast("Đã thêm sản phẩm vào giỏ hàng!", "success");
              } else {
                alert("Đã thêm sản phẩm vào giỏ hàng!");
              }
            } else {
              if (typeof showToast === 'function') {
                showToast(data.message || "Có lỗi xảy ra", "error");
              } else {
                alert(data.message || "Có lỗi xảy ra");
              }
            }
          })
          .catch(err => {
            console.error(err);
            if (typeof showToast === 'function') {
              showToast("Lỗi kết nối mạng!", "error");
            } else {
              alert("Lỗi kết nối mạng!");
            }
          });
      });
    });
  }

  // ===== Cart Page AJAX =====
  var isCartPage = document.querySelector(".cart-wrapper");
  if (!isCartPage) return;

  // Format number with dots (Vietnamese style)
  function formatPrice(num) {
    if (!num) return "0 ₫";
    return parseInt(num).toLocaleString('vi-VN') + " ₫";
  }

  // Update badge on header
  function updateBadge(totalQty) {
    var badge = document.getElementById("miniCartBadge");
    if (badge) badge.textContent = totalQty;
    var mobileBadge = document.getElementById("mobileCartBadge");
    if (mobileBadge) mobileBadge.textContent = totalQty;
    var bottomBadge = document.getElementById("bottomNavCartBadge");
    if (bottomBadge) bottomBadge.textContent = totalQty;
  }

  // Update quantity via AJAX

  document.querySelectorAll(".cart-wrapper .quantity-input").forEach(function (input) {
    input.addEventListener("change", function () {
      var productId = this.dataset.productId;
      var itemId = this.dataset.itemId;
      var quantity = parseInt(this.value);
      if (quantity < 1) {
        this.value = 1;
        quantity = 1;
      }

      fetch("/cart/update/" + productId, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity: quantity, itemId: itemId }),
      })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (data.success) {
            // Update item total
            var row = document.querySelector('.cart-item[data-item-id="' + itemId + '"]');
            if (!row) row = document.querySelector('.cart-item[data-product-id="' + productId + '"]');
            if (row) {
              row.querySelector(".cart-item-total").textContent = formatPrice(data.itemTotal);
            }
            // Update cart total
            var totalEl = document.getElementById("cartTotalPrice");
            if (totalEl) totalEl.textContent = formatPrice(data.cartTotal);
            // Update badge
            updateBadge(data.cartTotalQuantity);

          } else {
            showToast(data.message || "Lỗi cập nhật", "error");
          }
        })
        .catch(function (err) {
          console.error("Update error:", err);
          showToast("Lỗi kết nối!", "error");
        });
    });
  });

  // Remove item via AJAX
  document.querySelectorAll(".cart-remove-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var productId = this.dataset.productId;
      var itemId = this.dataset.itemId;

      if (!confirm("Bạn có chắc muốn xóa sản phẩm này khỏi giỏ hàng?")) return;

      fetch("/cart/remove/" + productId, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: itemId })
      })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (data.success) {
            // Remove row from DOM
            var row = document.querySelector('.cart-item[data-item-id="' + itemId + '"]');
            if (!row) row = document.querySelector('.cart-item[data-product-id="' + productId + '"]');
            if (row) row.remove();

            // Update cart total
            var totalEl = document.getElementById("cartTotalPrice");
            if (totalEl) totalEl.textContent = formatPrice(data.cartTotal);

            // Update badge
            updateBadge(data.cartTotalQuantity);

            // Toast
            showToast("Đã xóa sản phẩm khỏi giỏ hàng!", "success");

            // If cart is empty, reload to show empty state
            if (data.cartTotalQuantity === 0) {
              setTimeout(function () { window.location.reload(); }, 1000);
            }
          } else {
            showToast(data.message || "Lỗi xóa sản phẩm", "error");
          }
        })
        .catch(function (err) {
          console.error("Remove error:", err);
          showToast("Lỗi kết nối!", "error");
        });
    });
  });
});

// ===== SWIPER INITIALIZATION =====
document.addEventListener("DOMContentLoaded", function () {
  if (typeof Swiper !== 'undefined') {
    // New Arrivals Swiper
    var newArrivalsSwiper = new Swiper('.tz-new-arrivals-swiper', {
      slidesPerView: 2, // Mặc định trên Mobile
      spaceBetween: 15,
      autoplay: {
        delay: 3500,
        disableOnInteraction: false,
      },
      navigation: {
        nextEl: '.swiper-button-next',
        prevEl: '.swiper-button-prev',
      },
      breakpoints: {
        576: { slidesPerView: 2, spaceBetween: 20 },
        768: { slidesPerView: 3, spaceBetween: 20 },
        992: { slidesPerView: 4, spaceBetween: 24 }
      }
    });
  }
});

// ===== Product Gallery - Click to switch image =====
function changeGalleryImage(thumbEl, imgSrc) {
  var mainImg = document.getElementById("galleryMainImg");
  if (mainImg) {
    mainImg.src = imgSrc;
  }
  // Update active state
  var allThumbs = document.querySelectorAll(".tz-gallery-thumb");
  allThumbs.forEach(function (t) { t.classList.remove("active"); });
  thumbEl.classList.add("active");
}

// ===== Flash Sale Countdown Timer =====
document.addEventListener("DOMContentLoaded", function () {
  var flashSaleSection = document.getElementById("flashSaleSection");
  if (!flashSaleSection) return;

  var endTimeStr = flashSaleSection.getAttribute("data-end-time");
  if (!endTimeStr) return;

  var endTime = new Date(endTimeStr).getTime();

  var cdHours = document.getElementById("cd-hours");
  var cdMinutes = document.getElementById("cd-minutes");
  var cdSeconds = document.getElementById("cd-seconds");

  function updateCountdown() {
    var now = new Date().getTime();
    var distance = endTime - now;

    if (distance <= 0) {
      // Flash Sale ended
      flashSaleSection.style.display = "none";
      return;
    }

    var hours = Math.floor(distance / (1000 * 60 * 60));
    var minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
    var seconds = Math.floor((distance % (1000 * 60)) / 1000);

    if (cdHours) cdHours.textContent = hours < 10 ? "0" + hours : hours;
    if (cdMinutes) cdMinutes.textContent = minutes < 10 ? "0" + minutes : minutes;
    if (cdSeconds) cdSeconds.textContent = seconds < 10 ? "0" + seconds : seconds;
  }

  updateCountdown();
  setInterval(updateCountdown, 1000);
});

// ===== Voice Search (Web Speech API) =====
var voiceRecognition = null;
var voiceTargetInput = null;

function startVoiceSearch(inputId) {
  var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    alert("Trình duyệt của bạn không hỗ trợ tìm kiếm giọng nói. Vui lòng dùng Chrome hoặc Edge.");
    return;
  }

  voiceTargetInput = document.getElementById(inputId);
  var overlay = document.getElementById("voiceOverlay");
  var resultEl = document.getElementById("voiceResult");

  // Show overlay
  overlay.classList.add("active");
  resultEl.textContent = "";

  // Init recognition
  voiceRecognition = new SpeechRecognition();
  voiceRecognition.lang = "vi-VN"; // Tiếng Việt
  voiceRecognition.interimResults = true;
  voiceRecognition.maxAlternatives = 1;
  voiceRecognition.continuous = false;

  voiceRecognition.onresult = function(event) {
    var transcript = "";
    for (var i = event.resultIndex; i < event.results.length; i++) {
      transcript += event.results[i][0].transcript;
    }
    resultEl.textContent = '"' + transcript + '"';

    // If final result, fill input and search
    if (event.results[event.results.length - 1].isFinal) {
      if (voiceTargetInput) {
        voiceTargetInput.value = transcript;
      }
      setTimeout(function() {
        overlay.classList.remove("active");
        // Submit the search form
        if (voiceTargetInput) {
          var form = voiceTargetInput.closest("form");
          if (form) form.submit();
        }
      }, 800);
    }
  };

  voiceRecognition.onerror = function(event) {
    console.error("Voice search error:", event.error);
    resultEl.textContent = "Không nhận được giọng nói. Thử lại!";
    setTimeout(function() {
      overlay.classList.remove("active");
    }, 1500);
  };

  voiceRecognition.onend = function() {
    // If overlay is still active and no result, close after delay
    setTimeout(function() {
      if (overlay.classList.contains("active") && !resultEl.textContent.startsWith('"')) {
        overlay.classList.remove("active");
      }
    }, 2000);
  };

  voiceRecognition.start();
}

function stopVoiceSearch() {
  if (voiceRecognition) {
    voiceRecognition.abort();
    voiceRecognition = null;
  }
  var overlay = document.getElementById("voiceOverlay");
  if (overlay) overlay.classList.remove("active");
}

// ===== Autocomplete Search Suggest =====
(function() {
  var searchInput = document.getElementById("desktopSearchInput");
  var dropdown = document.getElementById("suggestDropdown");
  if (!searchInput || !dropdown) return;

  var debounceTimer = null;

  function formatPrice(num) {
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "đ";
  }

  searchInput.addEventListener("input", function() {
    var keyword = this.value.trim();
    clearTimeout(debounceTimer);

    if (keyword.length < 2) {
      dropdown.classList.remove("show");
      dropdown.innerHTML = "";
      return;
    }

    debounceTimer = setTimeout(function() {
      fetch("/products/suggest?keyword=" + encodeURIComponent(keyword))
        .then(function(res) { return res.json(); })
        .then(function(data) {
          if (!data || data.length === 0) {
            dropdown.innerHTML = '<div class="tz-suggest-empty">Không tìm thấy sản phẩm nào</div>';
            dropdown.classList.add("show");
            return;
          }

          var html = "";
          data.forEach(function(item) {
            var priceHtml = "";
            if (item.discount > 0) {
              priceHtml = '<span class="tz-suggest-price">' + formatPrice(item.priceNew) + '<span class="old-price">' + formatPrice(item.price) + '</span></span>';
            } else {
              priceHtml = '<span class="tz-suggest-price">' + formatPrice(item.price) + '</span>';
            }

            html += '<a class="tz-suggest-item" href="/products/detail/' + item.slug + '">' +
              '<img src="' + (item.thumbnail || '/client/images/placeholder.png') + '" alt="">' +
              '<div class="tz-suggest-info">' +
                '<div class="tz-suggest-title">' + item.title + '</div>' +
                priceHtml +
              '</div>' +
            '</a>';
          });

          dropdown.innerHTML = html;
          dropdown.classList.add("show");
        })
        .catch(function() {
          dropdown.classList.remove("show");
        });
    }, 300);
  });

  // Hide dropdown on blur (with delay for click)
  searchInput.addEventListener("blur", function() {
    setTimeout(function() {
      dropdown.classList.remove("show");
    }, 200);
  });

  // Show dropdown on focus if has content
  searchInput.addEventListener("focus", function() {
    if (dropdown.innerHTML.trim() && this.value.trim().length >= 2) {
      dropdown.classList.add("show");
    }
  });
})();

// ===== Wishlist Toggle =====
function toggleWishlist(btn) {
  var productId = btn.getAttribute("data-product-id");
  if (!productId) return;

  fetch("/wishlist/toggle", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ productId: productId })
  })
  .then(function(res) { return res.json(); })
  .then(function(data) {
    if (data.code === 401) {
      window.location.href = "/user/login";
      return;
    }
    if (data.code === 200) {
      var icon = btn.querySelector("i");
      if (data.action === "added") {
        btn.classList.add("active");
        icon.className = "fas fa-heart";
      } else {
        btn.classList.remove("active");
        icon.className = "far fa-heart";
      }
      // Update badge
      var wishlistBadge = document.getElementById("bottomNavWishlistBadge");
      if (wishlistBadge) {
        wishlistBadge.textContent = data.wishlistCount || 0;
      }
      // Show toast if available
      if (typeof showToast === "function") {
        showToast(data.message, "success");
      }
    }
  })
  .catch(function() {
    window.location.href = "/user/login";
  });
}

// ===== Price Range Quick Filter =====
function setPriceRange(min, max) {
  var minInput = document.querySelector('input[name="priceMin"]');
  var maxInput = document.querySelector('input[name="priceMax"]');
  if (minInput) minInput.value = min || "";
  if (maxInput) maxInput.value = max || "";
  var form = document.getElementById("filter-form");
  if (form) form.submit();
}

// ===== Product Compare =====
function getCompareList() {
  try { return JSON.parse(localStorage.getItem("compareList") || "[]"); }
  catch(e) { return []; }
}

function saveCompareList(list) {
  localStorage.setItem("compareList", JSON.stringify(list));
}

function toggleCompare(btn) {
  var id = btn.getAttribute("data-product-id");
  if (!id) return;
  var list = getCompareList();
  var idx = list.indexOf(id);

  if (idx === -1) {
    if (list.length >= 4) {
      alert("Chỉ được so sánh tối đa 4 sản phẩm!");
      return;
    }
    list.push(id);
    btn.classList.add("active");
  } else {
    list.splice(idx, 1);
    btn.classList.remove("active");
  }

  saveCompareList(list);
  updateCompareUI();
}

function clearCompare() {
  saveCompareList([]);
  updateCompareUI();
  // Remove active class from all compare buttons
  document.querySelectorAll(".tz-compare-btn").forEach(function(b) {
    b.classList.remove("active");
  });
}

function goCompare() {
  var list = getCompareList();
  if (list.length < 2) {
    alert("Chọn ít nhất 2 sản phẩm để so sánh!");
    return;
  }
  window.location.href = "/products/compare?ids=" + list.join(",");
}

function updateCompareUI() {
  var list = getCompareList();
  var bar = document.getElementById("compareBar");
  var countEl = document.getElementById("compareCount");

  if (bar) {
    if (list.length > 0) {
      bar.classList.add("show");
    } else {
      bar.classList.remove("show");
    }
  }
  if (countEl) {
    countEl.textContent = list.length;
  }

  // Highlight active buttons
  document.querySelectorAll(".tz-compare-btn").forEach(function(btn) {
    var id = btn.getAttribute("data-product-id");
    if (list.indexOf(id) !== -1) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
  });
}

// Init compare UI on page load
document.addEventListener("DOMContentLoaded", function() {
  updateCompareUI();
});

// ===== Mobile Menu Toggle =====
function toggleMobileMenu() {
  var overlay = document.getElementById('mobileMenuOverlay');
  var menu = document.getElementById('mobileMenu');
  var body = document.body;
  
  if (!overlay || !menu) return;
  
  var isActive = menu.classList.contains('active');
  
  if (isActive) {
    // Close menu
    menu.classList.remove('active');
    overlay.classList.remove('active');
    body.style.overflow = '';
    // Hide overlay completely after animation
    setTimeout(function() { 
      if (!menu.classList.contains('active')) {
        overlay.style.display = 'none'; 
      }
    }, 300);
  } else {
    // Open menu
    overlay.style.display = 'block';
    // Small delay to trigger CSS transition
    setTimeout(function() {
      overlay.classList.add('active');
      menu.classList.add('active');
    }, 10);
    body.style.overflow = 'hidden'; 
  }
}

// Highlight active link in mobile menu
document.addEventListener('DOMContentLoaded', function() {
  var currentPath = window.location.pathname;
  document.querySelectorAll('.tz-mobile-menu-link').forEach(function(link) {
    if (link.getAttribute('href') === currentPath) {
      link.classList.add('active');
    }
  });
});

// Close mobile menu on escape key
document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape') {
    var overlay = document.getElementById('mobileMenuOverlay');
    var menu = document.getElementById('mobileMenu');
    if (overlay && menu && overlay.classList.contains('active')) {
      toggleMobileMenu();
    }
  }
});

// Mobile submenu toggle
document.addEventListener('DOMContentLoaded', function() {
  document.querySelectorAll('.tz-mobile-menu-link').forEach(function(link) {
    link.addEventListener('click', function(e) {
      var parent = this.closest('.tz-mobile-menu-item');
      var submenu = parent.querySelector('.tz-mobile-submenu');
      
      if (submenu) {
        e.preventDefault();
        parent.classList.toggle('open');
      }
    });
  });
});

// ===== Trạng thái trực tuyến (Global - chạy trên mọi trang) =====
(function() {
  var myUserIdEl = document.getElementById("myUserId");
  if (!myUserIdEl) return; // Chưa đăng nhập -> không làm gì

  var userId = myUserIdEl.getAttribute("data-id");
  if (!userId) return;

  // socket được load từ /socket.io/socket.io.js (đã có trong layout)
  var globalSocket = io();
  globalSocket.emit("CLIENT_ONLINE", userId);
})();
