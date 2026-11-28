`default_nettype none

// Entrada sin pull-up en el .pcf: la resistencia externa se pone con clic derecho en el pin.
module top_pull (input wire a, output wire y);
    assign y = a;
endmodule
