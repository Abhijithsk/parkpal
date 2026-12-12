from routers.admin import router as admin_router
from routers.dining import router as dining_router
from routers.reservations import router as reservations_router
from routers.rides import router as rides_router

__all__ = ["admin_router", "dining_router", "reservations_router", "rides_router"]
